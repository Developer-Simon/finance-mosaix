import type { Db } from '../db/database';
import { NotFoundError } from '../errors.ts';
import { combineBlock, type CombineBlock, type CombinePart } from '../ledger/combine.ts';
import { bookingCandidates } from './match.ts';
import type { BookingCandidate, RowDecision, StatementPlan, StatementRow } from './plan.ts';
import type { LedgerTarget } from './accounts.ts';

export interface StatementGroup { keys: string[]; text: string; booking: 'new' | { link: number } }

/** Übertrag wie in der Oberfläche: Partner gewählt, oder eigener Übertrag ohne Entscheidung zum Partner. */
function isTransfer(row: StatementRow, decision: RowDecision | undefined): boolean {
  const partner = decision?.partner !== undefined ? decision.partner : row.partner;
  return partner !== null || (row.ownTransfer && decision?.partner === undefined);
}

export function rowPart(row: StatementRow, accountId: number, text: string, decision: RowDecision | undefined): CombinePart {
  return {
    date: row.bookingDate, dateIsEstimated: false, accountId, text, note: row.rawText,
    lines: [{ categoryId: decision?.categoryId ?? null, amountCents: row.cents, expression: null }],
    transfer: isTransfer(row, decision), correction: false, linked: false,
  };
}

export function groupCheck(db: Db, plan: StatementPlan, keys: readonly string[], decisions: Record<string, RowDecision> = {}): {
  block: CombineBlock | null;
  candidates: BookingCandidate[];
} {
  const found = [...new Set(keys)].map((key) => {
    for (const st of plan.statements) {
      const row = st.rows.find((r) => r.key === key);
      if (row) return { st, row };
    }
    throw new NotFoundError('The statement row was not found.');
  });
  // Neue Konten haben noch keine ID; negative Platzhalter halten sie auseinander.
  const fresh: string[] = [];
  const accountOf = (target: LedgerTarget): number => {
    if (typeof target === 'number') return target;
    if (!fresh.includes(target)) fresh.push(target);
    return -1 - fresh.indexOf(target);
  };
  const parts = found.map(({ st, row }) => rowPart(row, accountOf(st.account), row.text, decisions[row.key]));
  const block = combineBlock(parts);
  const first = found[0];
  if (block !== null || first === undefined || typeof first.st.account !== 'number') return { block, candidates: [] };
  const sum = found.reduce((total, { row }) => total + row.cents, 0);
  return { block, candidates: bookingCandidates(db, first.st.account, first.row.bookingDate.slice(0, 7), sum) };
}
