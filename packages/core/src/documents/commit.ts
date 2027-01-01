import { listBankAccounts } from '../balances/bankAccounts.ts';
import type { Db } from '../db/database.ts';
import { UnresolvedConflictsError } from '../errors.ts';
import type { BookingRef, LedgerOp } from '../ledger/types.ts';
import type { PortfolioOp } from '../portfolio/types.ts';
import { depotKey } from './assign.ts';
import { interestOps } from './interest.ts';
import { evaluateDocuments } from './plan.ts';
import type { DocumentInput, DocumentPlan } from './planTypes.ts';

/** Ergebnis der Auswertung eines Imports. Die Übernahme nutzt dieselbe Auswertung wie die Prüfung. */
export type DocumentEvaluation = ReturnType<typeof evaluateDocuments>;

const ibanOf = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase();

/** Schlüssel der Entscheidungen müssen im Plan vorkommen; sonst passt die Entscheidung zu nichts. */
function assertKnownKeys(plan: DocumentPlan, input: DocumentInput, depotIds: Map<string, number>): void {
  const holdingPrices = plan.holdings.flatMap((item) => item.prices.map((price) => price.key));
  const holdingQuantities = plan.holdings.flatMap((item) => item.quantities.map((quantity) => quantity.key));
  const rates = plan.interest.flatMap((item) => item.rates.map((rate) => rate.key));
  const checks: [Record<string, unknown> | undefined, string[]][] = [
    [input.decisions.securities, plan.securities.map((security) => security.key)],
    [input.decisions.entries, plan.entries.map((entry) => entry.key)],
    [input.decisions.prices, holdingPrices],
    [input.decisions.quantities, holdingQuantities],
    [input.decisions.rates, rates],
    [input.decisions.interest, plan.interest.map((item) => item.key)],
    [input.decisions.rowLinks, plan.rowLinks.map((link) => link.row)],
    [input.depots, [...depotIds.keys()]],
  ];
  for (const [given, known] of checks) {
    if (given === undefined) continue;
    if (Object.keys(given).some((key) => !known.includes(key))) {
      throw new UnresolvedConflictsError('Eine Entscheidung passt zu nichts im Import.');
    }
  }
}

/**
 * Prüft die Dokumente eines Imports, ohne etwas zu schreiben. Wirft UnresolvedConflictsError, wenn etwas offen ist
 * oder eine Entscheidung zu nichts passt. Läuft vor der Sicherung und liefert die Auswertung, die die Übernahme
 * danach weiterverwendet.
 */
export function assertDocuments(db: Db, input: DocumentInput): DocumentEvaluation {
  const evaluated = evaluateDocuments(db, input);
  const { plan, depotIds } = evaluated;
  if (plan.open.length > 0) throw new UnresolvedConflictsError('Im Import sind noch Entscheidungen offen.');
  assertKnownKeys(plan, input, depotIds);
  // Eine gewählte Buchung muss als Kandidat der Abrechnung gelten und darf keine andere Zeile belegen.
  for (const entry of plan.entries) {
    const explicit = input.decisions.entries?.[entry.key]?.booking;
    if (explicit === undefined || explicit === null) continue;
    if (JSON.stringify(entry.booking?.picked ?? null) !== JSON.stringify(explicit)) {
      throw new UnresolvedConflictsError('Eine gewählte Buchung passt zu keiner Abrechnung des Imports.');
    }
  }
  // Das Bankkonto einer Zinsabrechnung muss es geben und darf keine andere IBAN haben.
  const banks = listBankAccounts(db);
  for (const [iban, bankId] of Object.entries(input.interestAccounts)) {
    const bank = banks.find((b) => b.id === bankId);
    if (!bank) throw new UnresolvedConflictsError('Das Bankkonto der Zinsabrechnung fehlt.');
    if (bank.iban !== null && ibanOf(bank.iban) !== ibanOf(iban)) {
      throw new UnresolvedConflictsError('Das Bankkonto der Zinsabrechnung hat eine andere IBAN.');
    }
  }
  return evaluated;
}

/** Verknüpft einen Vorgang mit einer Buchung: neue Buchung des Batches oder vorhandene. */
function linkOf(tradeId: number, booking: BookingRef): PortfolioOp {
  if (booking === null) throw new UnresolvedConflictsError('Für diesen Vorgang fehlt die Buchung.');
  if ('create' in booking) return { type: 'linkNewTrade', tradeId, create: booking.create };
  return { type: 'linkTrade', tradeId, transactionId: booking.id };
}

/**
 * Operationen für die Übernahme der Dokumente: Entwurf des Depots, Verknüpfungen, Zinsen. Die Bankkonten zu den
 * IBANs löst der Aufrufer auf; `bookingOf` liefert die Buchung einer Zeile des Imports im Batch. `evaluated` ist
 * die Auswertung von `assertDocuments` vor der Sicherung; sie wird nicht neu berechnet, damit sich der Plan durch
 * die Kontenanlage nicht ändert.
 */
export function documentOps(
  db: Db, input: DocumentInput, resolve: { bookingOf(rowKey: string): BookingRef; bankIdOf(iban: string): number | null },
  evaluated: DocumentEvaluation,
): { ops: LedgerOp[]; trades: number; prices: number; rates: number } {
  const { plan, draft, links, depotIds } = evaluated;
  if (plan.open.length > 0) throw new UnresolvedConflictsError('Im Import sind noch Entscheidungen offen.');

  // Bankkonto eines Depots: das zur IBAN seiner Abrechnungen. Ohne IBAN oder ohne Bankkonto bleibt es leer.
  const ibanOfDepot = new Map<number, string>();
  for (const { document } of input.files) {
    if (document.form !== 'trade' || document.iban === null) continue;
    const depotId = depotIds.get(depotKey(document.depot));
    if (depotId !== undefined && !ibanOfDepot.has(depotId)) ibanOfDepot.set(depotId, ibanOf(document.iban));
  }
  const drafted = draft.ops();
  const savedDepots = new Set(drafted.flatMap((op) => (op.type === 'saveDepot' ? [op.depotId] : [])));
  const ops: LedgerOp[] = [];
  for (const [depotId, iban] of ibanOfDepot) {
    if (savedDepots.has(depotId)) continue;
    // Vorhandenes Depot ohne Bankkonto bekommt das zur IBAN.
    const row = db.prepare('SELECT name, bank_account_id AS bankId FROM depots WHERE id = ?').get(depotId) as
      { name: string; bankId: number | null } | undefined;
    const bank = resolve.bankIdOf(iban);
    if (row && row.bankId === null && bank !== null) ops.push({ type: 'saveDepot', depotId, name: row.name, bankAccountId: bank });
  }
  for (const op of drafted) {
    if (op.type === 'saveDepot' && op.bankAccountId === null) {
      const iban = ibanOfDepot.get(op.depotId);
      const bank = iban === undefined ? null : resolve.bankIdOf(iban);
      ops.push(bank === null ? op : { ...op, bankAccountId: bank });
    } else {
      ops.push(op);
    }
  }

  // Verknüpfungen: Vorgänge mit ihrer Buchung. Zeilen, die ein älterer Vorgang beansprucht, zählen ebenso.
  for (const link of links) {
    if ('id' in link.pick) ops.push(linkOf(link.tradeId, { id: link.pick.id }));
    else ops.push(linkOf(link.tradeId, resolve.bookingOf(link.pick.row)));
  }
  for (const link of plan.rowLinks) {
    if (link.linked) ops.push(linkOf(link.tradeId, resolve.bookingOf(link.row)));
  }

  // Zinsen: Sätze, danach die Zins-Markierungen.
  const interest = interestOps(db, plan.interest, resolve.bankIdOf);
  ops.push(...interest.ops);

  return { ops, trades: plan.counts.trades, prices: plan.counts.prices, rates: plan.counts.rates };
}
