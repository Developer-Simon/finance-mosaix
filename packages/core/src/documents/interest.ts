import type { Db } from '../db/database.ts';
import {
  getBankAccount, isInterestBearing, listBankAccounts, normalizeIban, rateAt, type BankAccount, type RateChange,
} from '../balances/bankAccounts.ts';
import { interestBookings, ownsAccount, type InterestBooking } from '../deposits/interest.ts';
import { canBeInterest } from '../deposits/interestMarks.ts';
import type { LedgerOp } from '../ledger/types.ts';
import { UnresolvedConflictsError } from '../errors.ts';
import type { DocumentInput, InterestState, PlannedInterest } from './planTypes.ts';

/** Tage, um die eine Buchung vom Abrechnungsdatum abweichen darf. */
const WINDOW_DAYS = 5;
const DAY_MS = 86_400_000;

const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const daysApart = (a: string, b: string): number => Math.abs(dayNumber(a) - dayNumber(b));
const shiftDays = (date: string, days: number): string => new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);
const withinWindow = (date: string, bookedOn: string): boolean => daysApart(date, bookedOn) <= WINDOW_DAYS;

/** Der Eintrag im Fenster um bookedOn, der am nächsten liegt. Bei Gleichstand gilt die erste Reihenfolge. */
function nearest<T extends { date: string }>(items: readonly T[], bookedOn: string): T | undefined {
  return items
    .filter((item) => withinWindow(item.date, bookedOn))
    .sort((a, b) => daysApart(a.date, bookedOn) - daysApart(b.date, bookedOn))[0];
}

/** IBAN wie im Import: normalisiert, sonst unverändert. */
const ibanOf = (iban: string): string => normalizeIban(iban) ?? iban;

/** Ein Teil eines Plan-Schlüssels: interest|IBAN|Datum (Teil 1 ist die IBAN), rate|IBAN|von|bis (Teil 3 ist bis). */
const partOfKey = (key: string, index: number): string => key.split('|')[index]!;

type RateBank = Pick<BankAccount, 'kind' | 'rateMilli' | 'rateChanges'>;

/** Ersetzt die Änderungen im Zeitraum (Grenzen eingeschlossen) durch eine Änderung zum ersten Tag, optional mit Wiederherstellung. */
function replaceRates(
  changes: readonly RateChange[], from: string, to: string, rateMilli: number, restore: RateChange | null,
): RateChange[] {
  const kept = changes.filter((change) => change.from < from || change.from > to);
  return [...kept, { from, rateMilli }, ...(restore ? [restore] : [])].sort((a, b) => a.from.localeCompare(b.from));
}

/** Buchungen auf dem Buchungskonto im Fenster um bookedOn, mit ihrer Summe. */
function bookingsOn(db: Db, accountId: number, bookedOn: string): { id: number; date: string; cents: number }[] {
  return db.prepare(
    `SELECT t.id AS id, t.date AS date, SUM(l.amount_cents) AS cents
       FROM transactions t
       JOIN transaction_lines l ON l.transaction_id = t.id
      WHERE t.account_id = ? AND t.is_correction = 0 AND t.date BETWEEN ? AND ?
      GROUP BY t.id, t.date
      ORDER BY t.date DESC, t.id DESC`,
  ).all(accountId, shiftDays(bookedOn, -WINDOW_DAYS), shiftDays(bookedOn, WINDOW_DAYS)) as { id: number; date: string; cents: number }[];
}

/**
 * Prüft die Zinsabrechnungen des Imports gegen die App. Läuft in der Reihenfolge der Abrechnungen, damit die Sätze
 * einer früheren Abrechnung für die folgenden gelten. Schreibt nichts; die Operationen kommen aus interestOps.
 */
export function planInterest(db: Db, input: DocumentInput): PlannedInterest[] {
  const banks = listBankAccounts(db);
  // Arbeitskopie der Sätze je Konto. Eine Abrechnung ändert sie, wenn ihr Satz übernommen wird.
  const working = new Map<number, RateBank>(
    banks.map((bank) => [bank.id, { kind: bank.kind, rateMilli: bank.rateMilli, rateChanges: [...bank.rateChanges] }]),
  );

  const documents = input.files
    .flatMap(({ document }) => (document.form === 'interest' ? [document] : []))
    .sort((a, b) => a.date.localeCompare(b.date) || ibanOf(a.iban).localeCompare(ibanOf(b.iban)));

  // Beginnsdaten aller Zeiträume des Imports je IBAN: Beginnt dort ein Zeitraum, gewinnt dessen Satz über eine Wiederherstellung.
  const starts = new Set(documents.flatMap((document) => document.periods.map((period) => `${ibanOf(document.iban)}|${period.from}`)));

  const planned: PlannedInterest[] = [];
  const seen = new Set<string>();
  for (const document of documents) {
    const iban = ibanOf(document.iban);
    const key = `interest|${iban}|${document.date}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const bankId = input.interestAccounts[iban] ?? null;
    const bank = banks.find((candidate) => candidate.id === bankId);
    const rateBank = bank === undefined ? undefined : working.get(bank.id);
    const firstRate = rateBank !== undefined && !isInterestBearing(rateBank);

    // Sätze: je Zeitraum gilt der App-Satz am ersten Tag. Eine Satzänderung im Zeitraum mit anderem Satz ist ein Konflikt.
    const rates: PlannedInterest['rates'] = [];
    if (rateBank !== undefined) {
      for (const period of document.periods) {
        const rateKey = `rate|${iban}|${period.from}|${period.to}`;
        const appMilli = rateAt(rateBank, period.from);
        if (appMilli === period.rateMilli) continue;
        const conflict = rateBank.rateChanges.some((change) => change.from >= period.from && change.from <= period.to && change.rateMilli !== period.rateMilli);
        const decided = input.decisions.rates?.[rateKey];
        const choice: 'take' | 'keep' | null = conflict ? (decided ?? null) : (decided ?? 'take');
        // Nach dem Zeitraum gilt wieder der Satz, der vorher galt, sofern kein Zeitraum dort beginnt und keine Änderung liegt.
        let restore: RateChange | null = null;
        if (choice === 'take') {
          const after = shiftDays(period.to, 1);
          const previous = rateAt(rateBank, after);
          restore = !starts.has(`${iban}|${after}`) && previous !== null && previous !== period.rateMilli
            && !rateBank.rateChanges.some((change) => change.from === after)
            ? { from: after, rateMilli: previous }
            : null;
        }
        rates.push({
          key: rateKey, from: period.from, rateMilli: period.rateMilli, appMilli, state: conflict ? 'conflict' : 'new', choice,
          ...(restore ? { restore } : {}),
        });
        if (choice === 'take') {
          rateBank.rateChanges = replaceRates(rateBank.rateChanges, period.from, period.to, period.rateMilli, restore);
        }
      }
    }

    // Buchung: der erste zutreffende Fall gilt.
    const amount = document.netCents;
    const counted = bank === undefined ? [] : interestBookings(db, bank, ownsAccount(banks, bank)).counted;
    const accountId = bank?.accountId ?? null;
    const candidates = accountId === null ? [] : bookingsOn(db, accountId, document.bookedOn);
    const countedHit = nearest(counted.filter((b) => b.cents === amount).map((b) => ({ id: b.transactionId, date: b.date, cents: b.cents })), document.bookedOn);
    // Zulässige Buchungen mit dem Betrag gehen vor; nur ohne eine solche gilt eine andere Buchung als no_category.
    const amountHits = candidates.filter((b) => b.cents === amount);
    const markHit = nearest(amountHits.filter((b) => canBeInterest(db, b.id)), document.bookedOn);
    const bookingHit = markHit ?? nearest(amountHits, document.bookedOn);
    const firstPeriodFrom = document.periods[0]?.from ?? document.bookedOn;
    const windowEnd = shiftDays(document.bookedOn, WINDOW_DAYS);

    let state: InterestState;
    let booking: PlannedInterest['booking'] = null;
    let mark = false;
    if (countedHit) {
      state = 'done';
      booking = countedHit;
    } else if (markHit) {
      state = 'mark';
      booking = markHit;
      mark = input.decisions.interest?.[key] ?? true;
    } else if (bookingHit) {
      state = 'no_category';
      booking = bookingHit;
    } else if (input.rows.some((row) => ibanOf(row.iban) === iban && row.cents === amount && withinWindow(row.date, document.bookedOn))) {
      state = 'with_statement';
    } else {
      const other = counted.find((b) => b.date >= firstPeriodFrom && b.date <= windowEnd && b.cents !== amount);
      if (other) {
        state = 'other_amount';
        booking = { id: other.transactionId, date: other.date, cents: other.cents };
      } else {
        state = 'missing';
      }
    }

    planned.push({
      key, bankAccountId: bank?.id ?? null, bankName: bank?.name ?? null, date: document.date, netCents: amount,
      bookedOn: document.bookedOn, rates, state, booking, mark, firstRate,
    });
  }
  return planned;
}

/**
 * Operationen für einen geprüften Plan: je Konto eine setRateChanges-Operation mit allen übernommenen Sätzen, danach
 * die Zins-Markierungen. Die Reihenfolge im Batch ist wichtig: erst den Satz, dann die Markierung.
 */
export function interestOps(
  db: Db, plan: readonly PlannedInterest[], bankIdOf: (iban: string) => number | null,
): { ops: LedgerOp[]; rates: number } {
  const changes = new Map<number, RateChange[]>();
  const marks: LedgerOp[] = [];
  let rates = 0;
  for (const item of plan) {
    const bankId = bankIdOf(partOfKey(item.key, 1));
    if (bankId === null) {
      if (item.rates.some((rate) => rate.choice === 'take')) throw new UnresolvedConflictsError('Das Bankkonto der Zinsabrechnung fehlt.');
      continue;
    }
    for (const rate of item.rates) {
      if (rate.choice !== 'take') continue;
      const current = changes.get(bankId) ?? getBankAccount(db, bankId).rateChanges;
      changes.set(bankId, replaceRates(current, rate.from, partOfKey(rate.key, 3), rate.rateMilli, rate.restore ?? null));
      rates++;
    }
    if (item.state === 'mark' && item.mark && item.booking) {
      marks.push({ type: 'markInterest', id: item.booking.id, mark: bankId });
    }
  }
  const setOps = [...changes].map(([bankAccountId, list]): LedgerOp => ({ type: 'setRateChanges', bankAccountId, changes: list }));
  return { ops: [...setOps, ...marks], rates };
}
