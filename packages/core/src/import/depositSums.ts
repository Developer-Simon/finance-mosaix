import type { Db } from '../db/database';
import { InvalidDepositError, UnresolvedConflictsError } from '../errors';
import { closeDateOf, creditsOf, monthOf, standAt } from '../deposits/calc';
import { listDeposits } from '../deposits/store';
import type { DepositData, DepositOp, StandKind } from '../deposits/types';
import type { BalanceValue } from '../ledger/types';
import { sameValue } from './balanceReconcile';
import type { DepositDiffRow, SumPart } from './depositReconcile';
import type { DiffAction, DiffStatus, RowAction } from './reconcile';

/** Monat liegt in der Laufzeit: nicht vor dem Beginn, nicht ab dem Schlussmonat. */
const inTerm = (data: DepositData, month: string): boolean => {
  const { terms } = data.deposit;
  const close = closeDateOf(data);
  return !((terms !== null && month < monthOf(terms.start)) || (close !== null && month >= monthOf(close)));
};

/** Vertrag mit einer Gutschrift in diesem Monat. */
const creditIn = (data: DepositData, month: string): boolean =>
  data.deposit.terms !== null && creditsOf(data.deposit.terms).some((c) => monthOf(c.date) === month);

const lastDayOf = (month: string): string => {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10);
};

/**
 * Abgleich einer Excel-Summenzeile mit den Festgeldern dahinter. `last` ist der Excel-Wert des letzten Imports.
 * Die Differenz zur Summe der Stände gehört später genau einem geeigneten Festgeld.
 */
export function reconcileSum(input: {
  key: string; name: string; month: string; excel: BalanceValue; members: DepositData[]; last: BalanceValue | null;
}): DepositDiffRow {
  const { key, name, month, excel, members, last } = input;
  const sum = members.reduce((total, data) => total + standAt(data, month).cents, 0);
  const diff = excel.cents - sum;
  const parts: SumPart[] = members.map((data) => {
    const cents = standAt(data, month).cents;
    return { depositId: data.deposit.id, name: data.deposit.name, cents, eligible: inTerm(data, month) && cents + diff >= 0 };
  });
  const base = { key, name, depositId: null, excel, app: { cents: sum, expression: null }, base: last, parts };

  if (diff === 0) {
    return { ...base, status: 'unchanged', defaultAction: 'take_excel', allowed: ['take_excel'], assign: null };
  }

  // Die Differenz gehört einem Festgeld: das einzige geeignete mit Gutschrift im Monat, sonst das einzige ohne Vertragsdaten.
  const candidates = members.map((data) => ({ data, part: parts.find((p) => p.depositId === data.deposit.id)! }))
    .filter((c) => c.part.eligible);
  const withCredit = candidates.filter((c) => creditIn(c.data, month));
  const withoutTerms = candidates.filter((c) => c.data.deposit.terms === null);
  const assign = withCredit.length === 1 ? withCredit[0]!.part.depositId
    : withoutTerms.length === 1 ? withoutTerms[0]!.part.depositId
      : null;

  const status: DiffStatus = last !== null && sameValue(excel, last) ? 'app_changed'
    : last === null || last.cents === sum ? 'excel_changed'
      : 'conflict';
  let defaultAction: DiffAction | null;
  let allowed: DiffAction[];
  if (status === 'app_changed') {
    defaultAction = 'keep_app'; allowed = ['keep_app', 'take_excel'];
  } else if (status === 'excel_changed') {
    defaultAction = assign !== null ? 'take_excel' : null; allowed = ['take_excel', 'keep_app'];
  } else {
    defaultAction = null; allowed = ['take_excel', 'keep_app'];
  }
  // Kein Festgeld kann die Differenz aufnehmen: nur der Wert der App bleibt.
  if (candidates.length === 0) {
    defaultAction = 'keep_app'; allowed = ['keep_app'];
  }

  // Zins, wenn die Differenz positiv ist und ein Vertrag im Monat eine Gutschrift hat oder sie höchstens 8 % der Summe beträgt.
  const interest = diff > 0 && (members.some((data) => creditIn(data, month)) || diff * 100 <= sum * 8);
  return {
    ...base, status, defaultAction, allowed,
    diffCents: diff, suggested: interest ? 'interest' : 'flow', assign,
  };
}

/**
 * Festgeld, dem die Differenz einer Summenzeile gehört: die Wahl, sonst der Vorschlag. Die Wahl muss zur Summe
 * gehören und die Differenz aufnehmen können. Die Fehler nennen weder Namen noch Beträge.
 */
export function sumChoiceOf(row: DepositDiffRow, assignments: Record<string, number>): number {
  const chosen = assignments[row.key] ?? row.assign ?? null;
  if (chosen === null) throw new UnresolvedConflictsError('The sum needs a contract for the difference.');
  const part = row.parts!.find((p) => p.depositId === chosen);
  if (part === undefined) throw new InvalidDepositError('The contract does not belong to the sum.');
  if (!part.eligible) throw new InvalidDepositError('The contract cannot take the difference.');
  return chosen;
}

/**
 * Festgeld → erster Monat, in dem eine Differenz aus einer Summe landet. Spätere Monate tragen sie im berechneten Stand weiter.
 */
export function carriedOf(
  rows: { row: DepositDiffRow; action: RowAction; month: string }[],
  assignments: Record<string, number>,
): Map<number, string> {
  const carried = new Map<number, string>();
  const sorted = rows
    .filter((r) => r.row.parts !== undefined && r.action === 'take_excel' && r.row.status !== 'unchanged')
    .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  for (const { row, month } of sorted) {
    const id = sumChoiceOf(row, assignments);
    if (!carried.has(id)) carried.set(id, month);
  }
  return carried;
}

/**
 * Schreib-Operationen für Summenzeilen. Es gilt immer der Stand vor dem Import, sonst würden sich Differenzen
 * über die Monate addieren. Festgelder, die schon in einem früheren Monat geschrieben wurden, behalten dort ihren Stand.
 */
export function sumOpsOf(
  db: Db,
  rows: { row: DepositDiffRow; action: RowAction; month: string }[],
  assignments: Record<string, number>,
  kinds: Record<string, StandKind>,
): { ops: DepositOp[]; count: number } {
  const existing = new Map(listDeposits(db).map((d) => [d.deposit.id, d]));
  const before = (id: number, month: string): number => standAt(existing.get(id)!, month).cents;
  const sorted = rows
    .filter((r) => r.row.parts !== undefined)
    .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));

  const ops: DepositOp[] = [];
  const endOps: DepositOp[] = [];
  const written = new Set<number>();
  let count = 0;
  for (const { row, action, month } of sorted) {
    const parts = row.parts!;
    if (action === 'end') {
      for (const part of parts) {
        const data = existing.get(part.depositId)!;
        // Nur Festgelder, die in diesem Monat laufen: ein später beginnender Vertrag bleibt offen.
        if (!inTerm(data, month)) continue;
        endOps.push({
          type: 'saveDeposit', depositId: part.depositId, name: data.deposit.name,
          terms: data.deposit.terms, closedOn: lastDayOf(month),
        });
      }
      count++;
      continue;
    }
    if (action !== 'take_excel' && action !== 'keep_app') continue;

    const chosen = action === 'take_excel' && row.status !== 'unchanged' ? sumChoiceOf(row, assignments) : null;

    for (const part of parts) {
      const hit = part.depositId === chosen;
      if (!hit && !written.has(part.depositId)) continue;
      const cents = before(part.depositId, month) + (hit ? row.diffCents! : 0);
      ops.push({
        type: 'setDepositStand', depositId: part.depositId, month, value: { cents, expression: null }, source: 'excel',
        ...(hit ? { kind: kinds[row.key] ?? row.suggested ?? null } : {}),
      });
      if (hit) written.add(part.depositId);
    }
    ops.push({ type: 'setDepositSumStand', name: row.name, month, excel: row.excel });
    if (chosen !== null) count++;
  }
  return { ops: [...ops, ...endOps], count };
}
