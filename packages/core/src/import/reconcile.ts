import type { Db } from '../db/database';
import { pendingCorrections } from '../balances/chain';
import { getTransaction } from '../ledger/transactions';
import type { BalanceValue, Transaction } from '../ledger/types';
import { canonFromSheetRow, canonFromTransaction, canonKey } from './canon';
import type { CanonRow, MappingContext } from './canon';
import { reconcileBalances } from './balanceReconcile';
import type { BankTarget } from './balanceReconcile';
import type { ParsedSheet } from './types';
import type { DepositDiffRow } from './depositReconcile';
import { uniqueMatches } from '../statements/match';

export type DiffStatus = 'new' | 'unchanged' | 'excel_changed' | 'app_changed' | 'conflict' | 'missing_in_excel';
export type DiffAction = 'add' | 'skip' | 'ignore' | 'take_excel' | 'keep_app' | 'keep' | 'delete' | 'end';
export type LinkAction = `link:${number}`;      // Excel-Zeile auf eine Buchung legen, wie take_excel
export type RowAction = DiffAction | LinkAction;
// Kandidat für eine Verknüpfung: Buchung aus einem Auszug oder offene Korrektur.
export interface DiffLink { transactionId: number; date: string; text: string; correction: boolean }
export interface DiffRow {
  key: string;                      // `${month}#${excelNr}` bzw. `tx:${id}` bei missing_in_excel
  sheet: string; month: string; excelNr: number | null; transactionId: number | null;
  status: DiffStatus; renumbered: boolean; previouslyDeleted: boolean; adopted: boolean;
  correction?: true;                // offene Korrektur, die mit der Excel-Zeile übernommen werden kann
  split?: true;                     // Excel-Zeile steht als mehrere Buchungen im Buch
  links?: DiffLink[];               // Verknüpfungskandidaten bei Zeilen ohne Zuordnung, die Buchungen aus Auszügen treffen
  excel: CanonRow | null; app: CanonRow | null; base: CanonRow | null;
  defaultAction: RowAction | null; allowed: DiffAction[];
}
// Stand aus dem Kontostandblock; key `balance:<Monat>#<Excel-Name klein>`, bei missing_in_excel `balance:<Monat>#id:<Bankkonto-Id>`.
export interface BalanceDiffRow {
  key: string; name: string; bankAccountId: number | null; status: DiffStatus;
  excel: BalanceValue | null; app: BalanceValue | null; base: BalanceValue | null;
  defaultAction: DiffAction | null; allowed: DiffAction[];
}
export interface SheetDiff {
  sheet: string; month: string; rows: DiffRow[]; counts: Record<DiffStatus | 'ignored', number>;
  balances: BalanceDiffRow[];       // counts bleibt Sache der Buchungen
  deposits: DepositDiffRow[];       // Festgelder des Blatts; counts bleibt Sache der Buchungen
}

interface Existing { tx: Transaction; excelNr: number; base: CanonRow; app: CanonRow; split: boolean }
interface Booking { tx: Transaction; canon: CanonRow; net: number }

const normalizedText = (text: string): string => text.trim().toLowerCase();
const netCents = (row: CanonRow): number => row.lines.reduce((sum, line) => sum + line.cents, 0);

export function reconcileSheet(
  db: Db, sheet: ParsedSheet, month: string, ctx: MappingContext, bankAccounts: Record<string, BankTarget> = {},
): SheetDiff {
  const incoming = sheet.rows.map((row) => ({ excelNr: row.excelNr, canon: canonFromSheetRow(row, sheet, ctx) }));

  const sources = db.prepare(
    'SELECT transaction_id, excel_nr, last_imported, split FROM import_sources WHERE month = ? ORDER BY excel_nr',
  ).all(month) as { transaction_id: number; excel_nr: number; last_imported: string; split: number }[];
  const existing: Existing[] = sources.map((source) => {
    const tx = getTransaction(db, source.transaction_id);
    return {
      tx,
      excelNr: source.excel_nr,
      base: JSON.parse(source.last_imported) as CanonRow,
      app: canonFromTransaction(db, tx),
      split: source.split === 1,
    };
  });

  // Zuordnung über die Nummer, danach Ausweichzuordnung über Text und Netto-Summe.
  const pairs = new Map<number, number>();          // Index eingehend → Index vorhanden
  const used = new Set<number>();                   // belegte vorhandene Zeilen
  const renumbered = new Set<number>();
  incoming.forEach((inc, i) => {
    const j = existing.findIndex((ex, k) => !used.has(k) && ex.excelNr === inc.excelNr);
    if (j >= 0) {
      pairs.set(i, j);
      used.add(j);
    }
  });
  incoming.forEach((inc, i) => {
    if (pairs.has(i)) return;
    const text = normalizedText(inc.canon.text);
    const net = netCents(inc.canon);
    const j = existing.findIndex((ex, k) => !used.has(k)
      && normalizedText(ex.base.text) === text && netCents(ex.base) === net);
    if (j >= 0) {
      pairs.set(i, j);
      used.add(j);
      renumbered.add(i);
    }
  });

  // Übernahme identischer App-Buchungen ohne Herkunft desselben Monats; läuft nach den Zuordnungen.
  // Verweise auf übernommene Zeilen werden vorher in tx:<id> umgeschrieben; zwei Durchgänge für Vorwärtsverweise.
  const candidates = db.prepare(
    `SELECT id FROM transactions WHERE date LIKE ? AND id NOT IN (SELECT transaction_id FROM import_sources) ORDER BY date, id`,
  ).all(`${month}-%`) as { id: number }[];
  const byKey = new Map<string, number[]>();
  for (const candidate of candidates) {
    const key = canonKey(canonFromTransaction(db, getTransaction(db, candidate.id)));
    byKey.set(key, [...(byKey.get(key) ?? []), candidate.id]);
  }
  const adopted = new Map<number, number>();        // Index eingehend → App-Buchung
  const adoptedByNr = new Map<number, number>();    // Excel-Nr. → App-Buchung (für Verweise)
  const adoptedTx = new Set<number>();
  const relinkAdopted = (canon: CanonRow): CanonRow => ({
    ...canon,
    lines: canon.lines.map((line) => {
      if (line.link === null) return line;
      const [linkMonth, nr] = line.link.split('#');
      const target = adoptedByNr.get(Number(nr));
      return linkMonth === month && target !== undefined ? { ...line, link: `tx:${target}` } : line;
    }),
  });
  for (let pass = 0; pass < 2; pass++) {
    incoming.forEach((inc, i) => {
      if (pairs.has(i) || adopted.has(i)) return;
      const hit = (byKey.get(canonKey(relinkAdopted(inc.canon))) ?? []).find((id) => !adoptedTx.has(id));
      if (hit === undefined) return;
      adopted.set(i, hit);
      adoptedTx.add(hit);
      adoptedByNr.set(inc.excelNr, hit);
    });
  }

  // Offene Korrekturen des Monats ohne Excel-Herkunft; eine geänderte Excel-Zeile mit gleichem Konto und Netto darf sie übernehmen.
  const openCorrections = pendingCorrections(db).filter((c) => c.date.startsWith(`${month}-`));
  const takenCorrections = new Set<number>();

  // Buchungen aus Auszügen des Monats ohne Excel-Herkunft; eine Excel-Zeile mit gleichem Konto und Netto darf sie verknüpfen.
  const statementBookings: Booking[] = (db.prepare(
    `SELECT t.id AS id FROM transactions t
      WHERE t.date LIKE ? AND t.is_correction = 0
        AND t.id NOT IN (SELECT transaction_id FROM import_sources)
        AND t.id IN (SELECT transaction_id FROM statement_sources WHERE transaction_id IS NOT NULL)
      ORDER BY t.date, t.id`,
  ).all(`${month}-%`) as { id: number }[])
    .filter((row) => !adoptedTx.has(row.id))
    .map((row) => {
      const tx = getTransaction(db, row.id);
      const canon = canonFromTransaction(db, tx);
      return { tx, canon, net: netCents(canon) };
    });
  const linkRows: { key: string; row: DiffRow }[] = [];

  const rows: SheetDiff['rows'] = [];
  const counts: SheetDiff['counts'] = {
    new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0, missing_in_excel: 0, ignored: 0,
  };

  incoming.forEach((inc, i) => {
    const E = canonKey(inc.canon);
    const j = pairs.get(i);
    const adoptedId = adopted.get(i);
    if (j === undefined && adoptedId !== undefined) {
      rows.push({
        key: `${month}#${inc.excelNr}`, sheet: sheet.name, month, excelNr: inc.excelNr, transactionId: adoptedId,
        status: 'unchanged', renumbered: false, previouslyDeleted: false, adopted: true,
        excel: inc.canon, app: canonFromTransaction(db, getTransaction(db, adoptedId)), base: null,
        defaultAction: 'take_excel', allowed: ['take_excel'],
      });
      counts.unchanged++;
      return;
    }
    if (j === undefined) {
      const tombstone = db.prepare(
        'SELECT last_imported FROM import_tombstones WHERE month = ? AND excel_nr = ?',
      ).get(month, inc.excelNr) as { last_imported: string } | undefined;
      if (tombstone?.last_imported === E) {
        counts.ignored++;
        return;
      }
      const accountId = typeof inc.canon.account === 'number' ? inc.canon.account : null;
      const net = netCents(inc.canon);
      const correctionHits = accountId === null ? [] : openCorrections.filter((c) => !adoptedTx.has(c.transactionId)
        && !takenCorrections.has(c.transactionId) && c.accountId === accountId && c.cents === net);
      const bookingHits = accountId === null ? [] : statementBookings.filter((b) => b.tx.accountId === accountId && b.net === net);
      if (bookingHits.length > 0) {
        // Mehrdeutig oder eindeutig: die Entscheidung entsteht nach allen Zeilen, über die Kanten der ganzen Tabelle.
        const links: DiffLink[] = [
          ...bookingHits.map((b) => ({ transactionId: b.tx.id, date: b.tx.date, text: b.tx.text, correction: false })),
          ...correctionHits.map((c) => {
            const tx = getTransaction(db, c.transactionId);
            return { transactionId: tx.id, date: tx.date, text: tx.text, correction: true };
          }),
        ];
        const row: DiffRow = {
          key: `${month}#${inc.excelNr}`, sheet: sheet.name, month, excelNr: inc.excelNr, transactionId: null,
          status: 'conflict', renumbered: false, previouslyDeleted: false, adopted: false,
          excel: inc.canon, app: null, base: null, defaultAction: null, allowed: ['add', 'skip', 'ignore'], links,
        };
        rows.push(row);
        linkRows.push({ key: `row:${i}`, row });
        counts.conflict++;
        return;
      }
      const correction = correctionHits[0];
      if (correction) {
        takenCorrections.add(correction.transactionId);
        rows.push({
          key: `${month}#${inc.excelNr}`, sheet: sheet.name, month, excelNr: inc.excelNr, transactionId: correction.transactionId,
          status: 'conflict', renumbered: false, previouslyDeleted: false, adopted: false, correction: true,
          excel: inc.canon, app: canonFromTransaction(db, getTransaction(db, correction.transactionId)), base: null,
          defaultAction: null, allowed: ['take_excel', 'add'],
        });
        counts.conflict++;
        return;
      }
      const previouslyDeleted = tombstone !== undefined;
      rows.push({
        key: `${month}#${inc.excelNr}`, sheet: sheet.name, month, excelNr: inc.excelNr, transactionId: null,
        status: 'new', renumbered: false, previouslyDeleted, adopted: false,
        excel: inc.canon, app: null, base: null,
        defaultAction: previouslyDeleted ? 'skip' : 'add', allowed: ['add', 'skip', 'ignore'],
      });
      counts.new++;
      return;
    }

    const ex = existing[j]!;
    const A = canonKey(ex.app);
    const B = canonKey(ex.base);
    let status: DiffStatus;
    let defaultAction: DiffAction | null;
    let allowed: DiffAction[];
    if (E === A) {
      status = 'unchanged'; defaultAction = 'take_excel'; allowed = ['take_excel'];
    } else if (A === B) {
      status = 'excel_changed'; defaultAction = 'take_excel'; allowed = ['take_excel', 'keep_app'];
    } else if (E === B) {
      status = 'app_changed'; defaultAction = 'keep_app'; allowed = ['keep_app', 'take_excel'];
    } else {
      status = 'conflict'; defaultAction = null; allowed = ['take_excel', 'keep_app'];
    }
    rows.push({
      key: `${month}#${inc.excelNr}`, sheet: sheet.name, month, excelNr: inc.excelNr, transactionId: ex.tx.id,
      status, renumbered: renumbered.has(i), previouslyDeleted: false, adopted: false,
      excel: inc.canon, app: ex.app, base: ex.base, defaultAction, allowed,
      ...(ex.split ? { split: true as const } : {}),
    });
    counts[status]++;
  });

  // Eindeutige Verknüpfungen: jede Buchung nur von einer Zeile, jede Zeile nur auf eine Buchung.
  const linkEdges = new Map<string, string[]>(linkRows.map(({ key, row }) => [key, (row.links ?? []).map((l) => `tx:${l.transactionId}`)]));
  const linkMatches = uniqueMatches(linkEdges);
  for (const { key, row } of linkRows) {
    const match = linkMatches.get(key);
    if (match === undefined) continue;
    const id = Number(match.slice('tx:'.length));
    row.defaultAction = `link:${id}`;
    row.transactionId = id;
    row.app = canonFromTransaction(db, getTransaction(db, id));
  }

  existing.forEach((ex, k) => {
    if (used.has(k)) return;
    rows.push({
      key: `tx:${ex.tx.id}`, sheet: sheet.name, month, excelNr: ex.excelNr, transactionId: ex.tx.id,
      status: 'missing_in_excel', renumbered: false, previouslyDeleted: false, adopted: false,
      excel: null, app: ex.app, base: ex.base, defaultAction: 'keep', allowed: ['keep', 'delete'],
    });
    counts.missing_in_excel++;
  });

  return { sheet: sheet.name, month, rows, counts, balances: reconcileBalances(db, sheet, month, bankAccounts), deposits: [] };
}
