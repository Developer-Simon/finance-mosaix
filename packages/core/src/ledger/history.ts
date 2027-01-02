import { applyStateOp, insertRow, isStateOp, restoreState, snapshotState, stateScope } from '../balances/store';
import type { StateScope, StateSnapshot } from '../balances/store';
import type { Db } from '../db/database';
import { NothingToUndoError } from '../errors';
import {
  createTransaction, deleteTransaction, dependentTransactionIds, linkLine, setImportSource, updateTransaction, writeTombstone,
} from './transactions';
import {
  applyStatementImport, clearStatements, insertStatements, restoreTransfers, snapshotStatements, statementScope,
} from '../statements/store';
import type { ImportStatementsOp, StatementSnapshot } from '../statements/store';
import {
  applyDepositOp, depositScope, isDepositOp, restoreDeposits, restoreSumStands, snapshotDeposits, snapshotSumStands,
} from '../deposits/store';
import type { DepositSnapshot } from '../deposits/store';
import { applyInterestMark } from '../deposits/interestMarks';
import { applyConvertOp, restoreBanks, snapshotBanks } from '../deposits/convert';
import type { BankSnapshot } from '../deposits/convert';
import type { DepositOp } from '../deposits/types';
import {
  applyPortfolioOp, assertPortfolio, isPortfolioOp, portfolioScope, restorePortfolio, snapshotPortfolio,
} from '../portfolio/store';
import type { PortfolioSnapshot } from '../portfolio/store';
import type { PortfolioOp } from '../portfolio/types';
import type { BatchResult, ImportSourceInput, LedgerOp, LinkRef } from './types';

type Row = Record<string, unknown>;
// origins: Auszugszeilen, die auf die Buchung zeigen, mit ihrer Teilzeile.
interface Snap { tx: Row; lines: Row[]; source: Row | null; mark: Row | null; origins: { id: number; lineId: number | null }[] }
type Snapshot = Map<number, Snap | null>;
interface Step {
  before: Snapshot; after: Snapshot;
  stateScope: StateScope; stateBefore: StateSnapshot; stateAfter: StateSnapshot;
  statementsBefore: StatementSnapshot; statementsAfter: StatementSnapshot;
  depositsBefore: DepositSnapshot; depositsAfter: DepositSnapshot;
  banksBefore: BankSnapshot; banksAfter: BankSnapshot;
  portfolioBefore: PortfolioSnapshot; portfolioAfter: PortfolioSnapshot;
  // Summenstände: ganze Tabelle, nur bei Batches mit Festgeld-Operationen (sonst null).
  sumsBefore: Row[] | null; sumsAfter: Row[] | null;
}

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');
const unique = (ids: readonly number[]) => [...new Set(ids)];

/** Rohzeilen aller Buchungen mit den angegebenen IDs; null, wenn die Buchung nicht existiert. */
function snapshot(db: Db, ids: readonly number[]): Snapshot {
  const result: Snapshot = new Map();
  for (const id of unique(ids)) {
    const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id) as Row | undefined;
    if (!tx) {
      result.set(id, null);
      continue;
    }
    const lines = db.prepare('SELECT * FROM transaction_lines WHERE transaction_id = ? ORDER BY id').all(id) as Row[];
    const source = (db.prepare('SELECT * FROM import_sources WHERE transaction_id = ?').get(id) as Row | undefined) ?? null;
    const origins = (db.prepare('SELECT id, line_id FROM statement_sources WHERE transaction_id = ? ORDER BY id').all(id) as { id: number; line_id: number | null }[])
      .map((r) => ({ id: r.id, lineId: r.line_id }));
    const mark = (db.prepare('SELECT * FROM interest_marks WHERE transaction_id = ?').get(id) as Row | undefined) ?? null;
    result.set(id, { tx, lines, source, mark, origins });
  }
  return result;
}

/** Stellt Buchungen und Stände aus den Snapshots wieder her. IDs mit null werden gelöscht. */
function restore(
  db: Db, snap: Snapshot, scope: StateScope, state: StateSnapshot, statements: StatementSnapshot, deposits: DepositSnapshot, banks: BankSnapshot,
  sums: Row[] | null, portfolio: PortfolioSnapshot,
): void {
  db.transaction((): void => {
    // Bankkonten zuerst: Stände und Auszüge verweisen auf sie.
    restoreBanks(db, banks);
    restoreState(db, scope, state);
    clearStatements(db, statements);
    const ids = [...snap.keys()];
    if (ids.length > 0) {
      const ph = placeholders(ids.length);
      db.prepare(`DELETE FROM import_sources WHERE transaction_id IN (${ph})`).run(...ids);
      db.prepare(`DELETE FROM transaction_lines WHERE transaction_id IN (${ph})`).run(...ids);
      db.prepare(`DELETE FROM transactions WHERE id IN (${ph})`).run(...ids);
    }
    const live = [...snap.values()].filter((s): s is Snap => s !== null);
    for (const s of live) insertRow(db, 'transactions', s.tx);
    for (const s of live) {
      for (const line of s.lines) insertRow(db, 'transaction_lines', { ...line, linked_line_id: null });
    }
    for (const s of live) {
      if (s.source) insertRow(db, 'import_sources', s.source);
    }
    // Das Löschen der Buchung hat die Zinsmarke entfernt; ein inzwischen gelöschtes Bankkonto nimmt sie mit.
    for (const s of live) {
      const bank = s.mark?.bank_account_id;
      if (s.mark && (bank == null || db.prepare('SELECT 1 FROM bank_accounts WHERE id = ?').get(bank))) insertRow(db, 'interest_marks', s.mark);
    }
    for (const s of live) {
      for (const line of s.lines) {
        if (line.linked_line_id != null) {
          db.prepare('UPDATE transaction_lines SET linked_line_id = ? WHERE id = ?').run(line.linked_line_id, line.id);
        }
      }
    }
    // Auszugszeilen kommen erst nach den Buchungen zurück; Paare und Herkünfte danach.
    insertStatements(db, statements);
    restoreTransfers(db, statements);
    for (const [id, s] of snap) {
      if (!s) continue;
      for (const origin of s.origins) {
        db.prepare('UPDATE statement_sources SET transaction_id = ?, line_id = ? WHERE id = ?').run(id, origin.lineId, origin.id);
      }
    }
    // Festgelder zuletzt: das Löschen der Buchungen hat ihre Verknüpfungen schon entfernt.
    restoreDeposits(db, deposits);
    if (sums !== null) restoreSumStands(db, sums);
    restorePortfolio(db, portfolio);
  })();
}

/** Transitive Hülle unter dependentTransactionIds: alle Buchungen, deren Verknüpfungen mit den IDs zusammenhängen. */
function closure(db: Db, ids: readonly number[]): number[] {
  const all = new Set(ids);
  let frontier = [...all];
  while (frontier.length > 0) {
    const next = dependentTransactionIds(db, frontier).filter((id) => !all.has(id));
    for (const id of next) all.add(id);
    frontier = next;
  }
  return [...all];
}

function summarize(snap: Snapshot): BatchResult {
  const updated: number[] = [];
  const deleted: number[] = [];
  for (const [id, s] of snap) (s === null ? deleted : updated).push(id);
  return { created: [], updated, deleted };
}

export class LedgerHistory {
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];

  constructor(private readonly db: Db, private readonly limit = 200) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /**
   * Führt alle Operationen atomar aus; ein Batch ist ein Undo-Schritt.
   * Phase 1 schreibt Buchungen, Herkunft und Tombstones. Phase 2 löst die Verweise (linkRef) auf,
   * sobald alle Buchungen des Batches existieren.
   */
  apply(ops: readonly LedgerOp[]): BatchResult {
    if (ops.length === 0) return { created: [], updated: [], deleted: [] };
    const { db } = this;
    const result = db.transaction((): BatchResult => {
      const statementScopeBefore = statementScope(db, ops);
      const targets = unique([
        ...ops.flatMap((op) => (op.type === 'create' || op.type === 'tombstone' || op.type === 'importStatements' || isStateOp(op) || isDepositOp(op) || isPortfolioOp(op) ? [] : [op.id])),
        ...statementScopeBefore.bookingIds,
      ]);
      const affected = unique(closure(db, targets));
      const before = snapshot(db, affected);
      const statementsBefore = snapshotStatements(db, statementScopeBefore.statementIds);
      const depositIds = depositScope(db, ops, affected);
      const depositsBefore = snapshotDeposits(db, depositIds);
      const portfolioIds = portfolioScope(db, ops, affected);
      const portfolioBefore = snapshotPortfolio(db, portfolioIds);
      const sumsBefore = ops.some(isDepositOp) ? snapshotSumStands(db) : null;
      const scope = stateScope(ops);
      const bankIds = ops.flatMap((op) => (op.type === 'savingsToDeposit' ? [op.bankAccountId] : []));
      const banksBefore = snapshotBanks(db, bankIds);
      const stateBefore = snapshotState(db, scope);
      const created: number[] = [];
      const pendingLinks: { lineId: number; ref: LinkRef }[] = [];
      const pendingSources: { txId: number; source: ImportSourceInput }[] = [];
      const importOps: ImportStatementsOp[] = [];
      const depositOps: DepositOp[] = [];
      const portfolioOps: PortfolioOp[] = [];
      for (const op of ops) {
        if (op.type === 'importStatements') {
          // Auszüge laufen nach allen Buchungen, damit create-Verweise aufgelöst sind.
          importOps.push(op);
          continue;
        }
        if (isDepositOp(op)) {
          // Festgeld-Operationen laufen nach den Buchungen und Auszügen, damit Verknüpfungen auf neue Buchungen zeigen.
          depositOps.push(op);
          continue;
        }
        if (isPortfolioOp(op)) {
          portfolioOps.push(op);
          continue;
        }
        if (isStateOp(op)) {
          applyStateOp(db, op);
          continue;
        }
        if (op.type === 'tombstone') {
          // Bewusst kein Undo-Eintrag: ein Tombstone bleibt auch nach Undo bestehen.
          writeTombstone(db, op.month, op.excelNr, op.lastImported);
          continue;
        }
        if (op.type === 'markInterest') {
          applyInterestMark(db, op.id, op.mark);
          continue;
        }
        if (op.type === 'delete') {
          deleteTransaction(db, op.id);
          continue;
        }
        // Verweise werden vorläufig ohne Betrag und ohne Link angelegt, Phase 2 setzt sie.
        const input = {
          ...op.input,
          lines: op.input.lines.map((line) => {
            const { linkRef, ...rest } = line;
            return linkRef ? { ...rest, amountCents: 0 } : line;
          }),
        };
        const tx = op.type === 'create' ? createTransaction(db, input) : updateTransaction(db, op.id, input);
        op.input.lines.forEach((line, index) => {
          if (line.linkRef) pendingLinks.push({ lineId: tx.lines[index]!.id, ref: line.linkRef });
        });
        if (op.source) pendingSources.push({ txId: tx.id, source: op.source });
        if (op.type === 'create') created.push(tx.id);
      }
      // Herkunft erst nach allen Operationen: Buchungen im Batch dürfen Excel-Nummern tauschen.
      // Das Teilen-Merkmal wird vor dem Löschen gelesen, sonst ginge es bei Quellen ohne Angabe verloren.
      const sources = pendingSources.map((pending) => {
        const old = db.prepare('SELECT split FROM import_sources WHERE transaction_id = ?').get(pending.txId) as { split: number } | undefined;
        return { txId: pending.txId, source: { ...pending.source, split: pending.source.split ?? old?.split === 1 } };
      });
      for (const pending of sources) db.prepare('DELETE FROM import_sources WHERE transaction_id = ?').run(pending.txId);
      for (const pending of sources) setImportSource(db, pending.txId, pending.source);
      for (const link of pendingLinks) linkLine(db, link.lineId, link.ref);
      const statementIds = [...statementScopeBefore.statementIds];
      for (const op of importOps) statementIds.push(...applyStatementImport(db, op, created));
      for (const op of depositOps) {
        if (op.type === 'depositToSavings' || op.type === 'savingsToDeposit') {
          const bankId = applyConvertOp(db, op);
          if (bankId !== null) {
            banksBefore.set(bankId, null);
            bankIds.push(bankId);
          }
        } else if (op.type === 'linkNewBooking') {
          applyDepositOp(db, { type: 'linkDeposit', depositId: op.depositId, transactionId: created[op.create]!, role: op.role });
        } else {
          applyDepositOp(db, op);
        }
      }
      for (const op of portfolioOps) {
        // Verweise auf Buchungen des Batches erst hier: die Buchungen existieren jetzt.
        if (op.type === 'linkNewTrade') applyPortfolioOp(db, { type: 'linkTrade', tradeId: op.tradeId, transactionId: created[op.create]! });
        else applyPortfolioOp(db, op);
      }
      if (portfolioOps.length > 0) assertPortfolio(db, portfolioIds.securityIds);
      const touched = unique([...affected, ...created]);
      const after = snapshot(db, closure(db, touched));
      for (const id of after.keys()) {
        if (!before.has(id)) before.set(id, null);
      }
      const statementsAfter = snapshotStatements(db, statementIds);
      for (const id of statementsAfter.keys()) {
        if (!statementsBefore.has(id)) statementsBefore.set(id, null);
      }
      const stateAfter = snapshotState(db, scope);
      const depositsAfter = snapshotDeposits(db, depositIds);
      const portfolioAfter = snapshotPortfolio(db, portfolioIds);
      const banksAfter = snapshotBanks(db, bankIds);
      const sumsAfter = sumsBefore === null ? null : snapshotSumStands(db);
      this.push({
        before, after, stateScope: scope, stateBefore, stateAfter, statementsBefore, statementsAfter, depositsBefore, depositsAfter, banksBefore, banksAfter,
        sumsBefore, sumsAfter, portfolioBefore, portfolioAfter,
      });
      return {
        created,
        updated: ops.flatMap((op) => (op.type === 'update' ? [op.id] : [])),
        deleted: ops.flatMap((op) => (op.type === 'delete' ? [op.id] : [])),
      };
    })();
    this.redoStack = [];
    return result;
  }

  // Der Schritt wird vor dem Wiederherstellen vom Stapel genommen: scheitert restore (z. B. weil eine
  // referenzierte Kategorie inzwischen fehlt), ist er verworfen und blockiert die älteren Schritte nicht.
  undo(): BatchResult {
    const step = this.undoStack.pop();
    if (!step) throw new NothingToUndoError();
    restore(this.db, step.before, step.stateScope, step.stateBefore, step.statementsBefore, step.depositsBefore, step.banksBefore, step.sumsBefore, step.portfolioBefore);
    this.redoStack.push(step);
    return summarize(step.before);
  }

  redo(): BatchResult {
    const step = this.redoStack.pop();
    if (!step) throw new NothingToUndoError();
    restore(this.db, step.after, step.stateScope, step.stateAfter, step.statementsAfter, step.depositsAfter, step.banksAfter, step.sumsAfter, step.portfolioAfter);
    this.undoStack.push(step);
    this.trim();
    return summarize(step.after);
  }

  /** Verwirft alle Undo- und Redo-Schritte. Nötig, wenn alte Schritte auf entfallene Konten zeigen. */
  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  private push(step: Step): void {
    this.undoStack.push(step);
    this.trim();
  }

  private trim(): void {
    while (this.undoStack.length > this.limit) this.undoStack.shift();
  }
}
