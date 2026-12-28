import type { Db } from '../db/database';
import { balanceMonths } from '../balances/chain';
import { balanceReport } from '../balances/report';
import { BalanceCaseTooLargeError, NoBalanceDifferenceError, NotFoundError } from '../errors';
import { excelSource, sourcesOf } from '../ledger/combineActions';
import { rememberedCategoryId, TRANSFER_CATEGORY } from '../ledger/metaCategory';
import { monthsBetween } from '../analytics/months';
import { normalizeParty } from '../suggestions/normalize';
import type { Anonymizer } from './anonymizer';

/** Höchstzahl an Buchungen und Umsätzen zusammen in einem Fall. */
export const CASE_LIMIT = 300;

export interface BalanceTarget { month: string; accountId: number | null; from: string | null }  // from null: automatisch

export interface CaseBooking {
  id: number; date: string; dateIsEstimated: boolean; cents: number; text: string; counterparty: string | null;
  accountId: number; accountName: string; source: 'statement' | 'excel' | 'manual';
  transfer: boolean; correction: boolean; statementCents: number | null; outside: boolean;
}

export interface CaseSource { id: number; date: string; cents: number; name: string; accountId: number; accountName: string; state: 'skipped' | 'deleted' }

export interface CaseMonth { month: string; bankCents: number | null; bookedCents: number | null; diffCents: number | null; jumpCents: number }

export interface BalanceCase {
  month: string; accountId: number | null; from: string; diffCents: number;
  accounts: { id: number; name: string }[];
  months: CaseMonth[]; bookings: CaseBooking[]; unbooked: CaseSource[];
}

const prevMonth = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

const nextMonth = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
};

const addDays = (date: string, days: number): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

const monthEnd = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** Differenz eines Monats; null ohne Stand, vor der Aufteilung bei einem Konto oder wenn das Konto fehlt. */
export function caseDiff(db: Db, month: string, accountId: number | null): number | null {
  const report = balanceReport(db, month);
  if (accountId === null) return report.total.diffCents;
  if (!report.perAccount) return null;
  return report.groups.find((g) => g.accountId === accountId)?.diffCents ?? null;
}

/** Erster Monat mit einem Stand der betroffenen Bankkonten. */
function firstStandMonth(db: Db, accountId: number | null): string | null {
  const row = db.prepare(
    `SELECT MIN(c.month) AS first FROM balance_checks c JOIN bank_accounts b ON b.id = c.bank_account_id
      WHERE c.amount_cents IS NOT NULL AND (? IS NULL OR b.account_id = ?)`,
  ).get(accountId, accountId) as { first: string | null };
  return row.first;
}

/** Rückwärts vom Vormonat bis zum ersten Monat mit Differenz 0; danach beginnt der Fall. */
function autoFrom(db: Db, month: string, accountId: number | null): string {
  const earliest = firstStandMonth(db, accountId) ?? month;
  for (let m = prevMonth(month); m >= earliest; m = prevMonth(m)) {
    if (caseDiff(db, m, accountId) === 0) return nextMonth(m);
  }
  return earliest;
}

/** Prüft den Monat und das Konto; liefert die Gruppen des Falls und die Differenz. */
function checkTarget(db: Db, month: string, accountId: number | null): { accounts: { id: number; name: string }[]; diffCents: number } {
  const report = balanceReport(db, month);
  let accounts: { id: number; name: string }[];
  if (accountId !== null) {
    const group = report.groups.find((g) => g.accountId === accountId);
    if (!report.perAccount || !group) throw new NotFoundError('The account is not part of this month.');
    accounts = [{ id: group.accountId, name: group.name }];
  } else {
    accounts = report.groups.map((g) => ({ id: g.accountId, name: g.name }));
  }
  const diff = caseDiff(db, month, accountId);
  if (diff === null || diff === 0) throw new NoBalanceDifferenceError();
  return { accounts, diffCents: diff };
}

interface Collected { bookings: CaseBooking[]; unbooked: CaseSource[] }

/** Buchungen und Umsätze von `from` bis Monatsende, dazu je sieben Tage davor und danach. */
function collect(db: Db, month: string, accountId: number | null, from: string): Collected {
  const start = addDays(`${from}-01`, -7);
  const end = addDays(monthEnd(month), 7);
  const transferId = rememberedCategoryId(db, TRANSFER_CATEGORY.key);
  const fromDate = `${from}-01`;
  const monthLast = monthEnd(month);

  const rows = db.prepare(
    `SELECT t.id AS id, t.date AS date, t.date_is_estimated AS estimated, t.account_id AS accountId,
            a.name AS accountName, t.text AS text, t.is_correction AS correction,
            (SELECT COALESCE(SUM(l.amount_cents), 0) FROM transaction_lines l WHERE l.transaction_id = t.id) AS cents
       FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.date BETWEEN ? AND ? AND (? IS NULL OR t.account_id = ?)
      ORDER BY t.date, t.id`,
  ).all(start, end, accountId, accountId) as {
    id: number; date: string; estimated: number; accountId: number; accountName: string; text: string;
    correction: number; cents: number;
  }[];

  const bookings: CaseBooking[] = rows.map((row) => {
    const sources = sourcesOf(db, row.id);
    const lines = db.prepare('SELECT category_id AS categoryId FROM transaction_lines WHERE transaction_id = ?')
      .all(row.id) as { categoryId: number | null }[];
    // Gegenpartei nur, wenn alle Umsätze denselben Schlüssel haben.
    const keys = new Set(sources.map((s) => normalizeParty(s.counterparty ?? '')));
    const key = keys.size === 1 ? [...keys][0] : '';
    const common = sources.length > 0 && key !== '' ? sources[0]!.counterparty : null;
    const statementSum = sources.reduce((sum, s) => sum + s.amount_cents, 0);
    const source: CaseBooking['source'] = sources.length > 0 ? 'statement' : excelSource(db, row.id) !== null ? 'excel' : 'manual';
    return {
      id: row.id,
      date: row.date,
      dateIsEstimated: row.estimated === 1,
      cents: row.cents,
      text: row.text,
      counterparty: common,
      accountId: row.accountId,
      accountName: row.accountName,
      source,
      transfer: sources.some((s) => s.transfer_source_id !== null)
        || (transferId !== null && lines.some((l) => l.categoryId === transferId)),
      correction: row.correction === 1,
      statementCents: sources.length > 0 && statementSum !== row.cents ? statementSum : null,
      outside: row.date < fromDate || row.date > monthLast,
    };
  });

  const unbooked = db.prepare(
    `SELECT s.id AS id, s.booking_date AS date, s.amount_cents AS cents, s.counterparty AS counterparty,
            s.operation AS operation, s.skipped AS skipped, b.account_id AS accountId, a.name AS accountName
       FROM statement_sources s
       JOIN bank_accounts b ON b.id = s.bank_account_id
       JOIN accounts a ON a.id = b.account_id
      WHERE s.transaction_id IS NULL AND s.booking_date BETWEEN ? AND ? AND (? IS NULL OR b.account_id = ?)
      ORDER BY s.booking_date, s.id`,
  ).all(start, end, accountId, accountId) as {
    id: number; date: string; cents: number; counterparty: string | null; operation: string;
    skipped: number; accountId: number; accountName: string;
  }[];

  return {
    bookings,
    unbooked: unbooked.map((u) => ({
      id: u.id,
      date: u.date,
      cents: u.cents,
      name: u.counterparty && u.counterparty.trim() !== '' ? u.counterparty : u.operation,
      accountId: u.accountId,
      accountName: u.accountName,
      state: u.skipped === 1 ? 'skipped' : 'deleted',
    })),
  };
}

/** Fall für einen Monat und ein Konto; wirft bei fehlender Differenz oder zu vielen Buchungen. */
export function loadBalanceCase(db: Db, target: BalanceTarget): BalanceCase {
  const { accounts, diffCents } = checkTarget(db, target.month, target.accountId);
  // Ein Beginn nach dem Zielmonat ergibt keinen Zeitraum; dann beginnt der Fall im Zielmonat.
  const requested = target.from ?? autoFrom(db, target.month, target.accountId);
  const from = requested > target.month ? target.month : requested;
  const balances = balanceMonths(db, from, target.month);

  const months: CaseMonth[] = monthsBetween(from, target.month).map((month) => {
    const report = balanceReport(db, month);
    const balance = balances.find((b) => b.month === month)!;
    const scope = target.accountId === null
      ? { recorded: report.total.recorded, bankCents: report.total.bankCents, bookedCents: report.total.bookedCents, diffCents: report.total.diffCents }
      : (() => {
        const group = report.groups.find((g) => g.accountId === target.accountId);
        return group
          ? { recorded: group.recorded, bankCents: group.bankCents, bookedCents: group.bookedCents, diffCents: group.diffCents }
          : { recorded: 0, bankCents: 0, bookedCents: null, diffCents: null };
      })();
    const jumpCents = target.accountId === null
      ? (balance.baseline ? 0 : balance.jumpCents)
      : (balance.jumpAccountId === target.accountId && !balance.baseline ? balance.jumpCents : 0);
    return {
      month,
      bankCents: scope.recorded > 0 ? scope.bankCents : null,
      bookedCents: scope.bookedCents,
      diffCents: scope.diffCents,
      jumpCents,
    };
  });

  const { bookings, unbooked } = collect(db, target.month, target.accountId, from);
  if (bookings.length + unbooked.length > CASE_LIMIT) throw new BalanceCaseTooLargeError();

  return { month: target.month, accountId: target.accountId, from, diffCents, accounts, months, bookings, unbooked };
}

/** Je möglichem Beginn, vom automatischen bis zum gewählten Monat, die Zahl der Buchungen und Umsätze; ältester zuerst. */
export function caseStarts(db: Db, target: BalanceTarget): { month: string; count: number }[] {
  checkTarget(db, target.month, target.accountId);
  const first = autoFrom(db, target.month, target.accountId);
  return monthsBetween(first, target.month).map((month) => {
    const { bookings, unbooked } = collect(db, target.month, target.accountId, month);
    return { month, count: bookings.length + unbooked.length };
  });
}

/** Nutzlast für den Assistenten: nur Kürzel, keine Ids, keine Texte. */
export function balanceCasePayload(c: BalanceCase, names: Anonymizer, obscure: boolean): string {
  const amount = (cents: number): string => names.amount(cents, obscure);
  const payload = {
    month: c.month,
    difference: amount(c.diffCents),
    accounts: c.accounts.map((a) => names.account(a.id, a.name)),
    months: c.months.map((m) => ({
      month: m.month,
      ...(m.bankCents !== null ? { bank: amount(m.bankCents) } : {}),
      ...(m.bookedCents !== null ? { booked: amount(m.bookedCents) } : {}),
      ...(m.diffCents !== null ? { difference: amount(m.diffCents) } : {}),
      ...(m.jumpCents !== 0 ? { openingJump: amount(m.jumpCents) } : {}),
    })),
    bookings: c.bookings.map((b) => {
      const key = b.counterparty ?? b.text;
      const name = names.name(key);
      const text = names.name(b.text);
      const ref = names.booking({ id: b.id, date: b.date, cents: b.cents, name: key });
      return {
        ref,
        date: b.date,
        ...(b.dateIsEstimated ? { dateEstimated: true } : {}),
        amount: amount(b.cents),
        ...(name !== null ? { name } : {}),
        ...(text !== null && text !== name ? { text } : {}),
        account: names.account(b.accountId, b.accountName),
        source: b.source,
        ...(b.statementCents !== null ? { statementAmount: amount(b.statementCents) } : {}),
        ...(b.transfer ? { transfer: true } : {}),
        ...(b.correction ? { correction: true } : {}),
        ...(b.outside ? { outside: true } : {}),
      };
    }),
    unbooked: c.unbooked.map((u) => {
      const name = names.name(u.name);
      return {
        ref: names.source({ id: u.id, date: u.date, cents: u.cents, name: u.name }),
        date: u.date,
        amount: amount(u.cents),
        ...(name !== null ? { name } : {}),
        account: names.account(u.accountId, u.accountName),
        state: u.state,
      };
    }),
  };
  return JSON.stringify(payload);
}
