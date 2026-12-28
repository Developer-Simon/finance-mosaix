import type { Db } from '../db/database';
import { addMonths } from '../deposits/calc';
import { depositsByContractRef, getDeposit, listDeposits, nextDepositId } from '../deposits/store';
import { previewSplit, splitOps, type SplitPart, type SplitPreview } from '../deposits/split';
import type { DepositData, DepositOp, DepositTerms, InterestMode } from '../deposits/types';
import { UnresolvedConflictsError } from '../errors';
import type { DepositConfirmation } from './types';

export interface ConfirmationFile { sha256: string; confirmation: DepositConfirmation }
export type ConfirmationDecision =
  | { as: 'skip' }
  | { as: 'new'; name: string; mode: InterestMode }
  | { as: 'fill'; depositId: number; mode: InterestMode; overwrite?: boolean }
  | { as: 'part'; depositId: number; name: string; mode: InterestMode };
export type ConfirmationDecisions = Record<string, ConfirmationDecision>;   // Schlüssel: sha256

export interface ConfirmationItem {
  key: string; bank: string; principalCents: number; rateMilli: number; months: number; start: string;
  maturity: string;                  // aus Beginn und Laufzeit, damit rechnet die App
  printedMaturity: string | null;    // nur bei Abweichung
  known: string | null;              // Name des Festgelds mit dieser Kennung
  name: string; mode: InterestMode | null;
  preset: { as: 'new' } | { as: 'skip' } | { as: 'fill'; depositId: number };
}
export interface ConfirmationTarget { depositId: number; name: string; terms: DepositTerms | null; canSplit: boolean }
export interface ConfirmationPlan { items: ConfirmationItem[]; targets: ConfirmationTarget[] }
export type ConfirmationProblem = 'known' | 'name' | 'name_taken' | 'target_gone' | 'target_twice' | 'differs' | 'whole' | 'too_much';
export interface ConfirmationSplit { depositId: number; name: string; standCents: number; partsCents: number; restCents: number; deviations: SplitPreview['deviations']; bookings: number }
export interface ConfirmationCheck { problems: { key: string; reason: ConfirmationProblem }[]; splits: ConfirmationSplit[] }

const NAME_MAX = 60;
const BANK_MAX = 40;
const norm = (name: string): string => name.trim().toLowerCase();

/** Je Kennung nur die erste Datei; weitere Dateien mit derselben Kennung zählen nicht. */
function unique(files: readonly ConfirmationFile[]): ConfirmationFile[] {
  const seen = new Set<string>();
  return files.filter((f) => {
    if (seen.has(f.confirmation.contractRef)) return false;
    seen.add(f.confirmation.contractRef);
    return true;
  });
}

/** Die Entscheidungen zu den Dateien, ohne „Überspringen“. */
function decided(list: readonly ConfirmationFile[], decisions: ConfirmationDecisions): { file: ConfirmationFile; decision: ConfirmationDecision }[] {
  const result: { file: ConfirmationFile; decision: ConfirmationDecision }[] = [];
  for (const file of list) {
    const decision = decisions[file.sha256];
    if (decision && decision.as !== 'skip') result.push({ file, decision });
  }
  return result;
}

const termsOf = (c: DepositConfirmation, mode: InterestMode): DepositTerms =>
  ({ principalCents: c.principalCents, rateMilli: c.rateMilli, start: c.start, months: c.months, mode });

/** Letzter echter Stand eines Festgelds. */
function lastReal(data: DepositData): { month: string; cents: number } | null {
  let last: { month: string; cents: number } | null = null;
  for (const stand of data.stands) {
    if (stand.value && (last === null || stand.month > last.month)) last = { month: stand.month, cents: stand.value.cents };
  }
  return last;
}

/** Ziele: Festgelder ohne Kennung und ohne Sparplan. last: letzter echter Stand je Ziel. */
function loadTargets(db: Db): { targets: ConfirmationTarget[]; last: Map<number, { month: string; cents: number }> } {
  const known = new Set([...depositsByContractRef(db).values()].map((v) => v.id));
  const targets: ConfirmationTarget[] = [];
  const last = new Map<number, { month: string; cents: number }>();
  for (const data of listDeposits(db)) {
    const { id, name, terms } = data.deposit;
    if (known.has(id) || terms?.saving !== undefined) continue;
    const real = lastReal(data);
    if (real) last.set(id, real);
    targets.push({ depositId: id, name, terms, canSplit: terms === null && real !== null && real.cents > 0 });
  }
  return { targets, last };
}

/** Der Vorschlagsname: Bank auf 40 Zeichen, sonst mit Fälligkeitsmonat und laufender Nummer, bis er frei ist. */
function suggestName(c: DepositConfirmation, maturity: string, taken: Set<string>): string {
  const bank = c.bank.trim().slice(0, BANK_MAX).trimEnd();
  const base = `${bank} ${c.months === 1 ? '1 Monat' : `${c.months} Monate`}`;
  const month = `${maturity.slice(5, 7)}/${maturity.slice(0, 4)}`;
  let name = base;
  if (taken.has(norm(name))) name = `${base} ${month}`;
  for (let n = 2; taken.has(norm(name)); n++) name = `${base} ${month} ${n}`;
  taken.add(norm(name));
  return name;
}

/** Das eine Ziel, das zu der Bestätigung passt: erst über die Vertragsdaten, sonst über einen Stand in Höhe des Betrags. */
function presetTarget(c: DepositConfirmation, targets: ConfirmationTarget[], last: Map<number, { cents: number }>): number | null {
  const byTerms = targets.filter((t) => t.terms !== null && t.terms.principalCents === c.principalCents
    && t.terms.start === c.start && t.terms.months === c.months);
  if (byTerms.length === 1) return byTerms[0]!.depositId;
  const byStand = targets.filter((t) => t.canSplit && last.get(t.depositId)?.cents === c.principalCents);
  return byStand.length === 1 ? byStand[0]!.depositId : null;
}

export function planConfirmations(db: Db, files: readonly ConfirmationFile[]): ConfirmationPlan {
  const list = unique(files);
  const { targets, last } = loadTargets(db);
  const known = depositsByContractRef(db);
  const taken = new Set(listDeposits(db).map((d) => norm(d.deposit.name)));
  const targetOf = list.map((f) => (known.has(f.confirmation.contractRef) ? null : presetTarget(f.confirmation, targets, last)));
  // Zwei Bestätigungen auf dasselbe Ziel: beide werden neu angelegt.
  const uses = new Map<number, number>();
  for (const id of targetOf) if (id !== null) uses.set(id, (uses.get(id) ?? 0) + 1);

  const items = list.map((f, i): ConfirmationItem => {
    const c = f.confirmation;
    const maturity = addMonths(c.start, c.months);
    const hit = known.get(c.contractRef) ?? null;
    const id = targetOf[i] ?? null;
    const single = id !== null && uses.get(id) === 1 ? id : null;
    const preset: ConfirmationItem['preset'] = hit !== null ? { as: 'skip' }
      : single !== null ? { as: 'fill', depositId: single } : { as: 'new' };
    const target = single !== null ? targets.find((t) => t.depositId === single) : undefined;
    const mode: InterestMode | null = target?.terms ? target.terms.mode : c.months <= 12 ? 'end' : null;
    return {
      key: f.sha256, bank: c.bank, principalCents: c.principalCents, rateMilli: c.rateMilli, months: c.months, start: c.start,
      maturity, printedMaturity: c.maturity === maturity ? null : c.maturity, known: hit?.name ?? null,
      name: suggestName(c, maturity, taken), mode, preset,
    };
  });
  return { items, targets };
}

interface Group { target: ConfirmationTarget; month: string; parts: { key: string; part: SplitPart }[]; rest: number }
interface Evaluation { problems: ConfirmationCheck['problems']; splits: ConfirmationSplit[]; groups: Group[] }

/** Prüft alle Entscheidungen und rechnet die Aufteilungen; schreibt nichts. */
function evaluate(db: Db, list: readonly ConfirmationFile[], decisions: ConfirmationDecisions): Evaluation {
  const known = depositsByContractRef(db);
  const { targets, last } = loadTargets(db);
  const byId = new Map(targets.map((t) => [t.depositId, t]));
  const active = decided(list, decisions);
  const reason = new Map<string, ConfirmationProblem>();

  for (const { file } of active) {
    if (known.has(file.confirmation.contractRef)) reason.set(file.sha256, 'known');
  }
  // Ein Ziel gehört einer Ergänzung allein; mehrere Teile desselben Festgelds sind eine Aufteilung.
  const uses = new Map<number, { total: number; fills: number }>();
  for (const { decision } of active) {
    if (decision.as !== 'fill' && decision.as !== 'part') continue;
    const use = uses.get(decision.depositId) ?? { total: 0, fills: 0 };
    use.total += 1;
    if (decision.as === 'fill') use.fills += 1;
    uses.set(decision.depositId, use);
  }
  for (const { file, decision } of active) {
    if (reason.has(file.sha256) || (decision.as !== 'fill' && decision.as !== 'part')) continue;
    const target = byId.get(decision.depositId);
    const use = uses.get(decision.depositId)!;
    if (!target || (decision.as === 'part' && !target.canSplit)) reason.set(file.sha256, 'target_gone');
    else if (use.fills > 0 && use.total > 1) reason.set(file.sha256, 'target_twice');
  }

  // Teile je Ziel: der Stand am letzten echten Monat entscheidet, was übrig bleibt.
  const grouped = new Map<number, Group>();
  for (const { file, decision } of active) {
    if (reason.has(file.sha256) || decision.as !== 'part') continue;
    const target = byId.get(decision.depositId)!;
    let group = grouped.get(target.depositId);
    if (!group) {
      group = { target, month: last.get(target.depositId)!.month, parts: [], rest: 0 };
      grouped.set(target.depositId, group);
    }
    const c = file.confirmation;
    group.parts.push({ key: file.sha256, part: { name: decision.name.trim(), terms: termsOf(c, decision.mode), contractRef: c.contractRef } });
  }
  const groups: Group[] = [];
  const splits: ConfirmationSplit[] = [];
  for (const group of grouped.values()) {
    const preview = previewSplit(db, group.target.depositId, { month: group.month, parts: group.parts.map((p) => p.part), keepRest: true });
    group.rest = preview.restCents;
    groups.push(group);
    splits.push({
      depositId: group.target.depositId, name: group.target.name, standCents: preview.standCents, partsCents: preview.partsCents,
      restCents: preview.restCents, deviations: preview.deviations, bookings: preview.bookings.length,
    });
  }

  // Namen: ein aufgeteiltes Festgeld gibt seinen Namen nur seinen eigenen Teilen frei, und nur ohne Rest.
  const owner = new Map<string, number>();
  for (const data of listDeposits(db)) owner.set(norm(data.deposit.name), data.deposit.id);
  const freed = new Set(groups.filter((g) => g.rest <= 0).map((g) => g.target.depositId));
  const claimed = new Set<string>();
  for (const { file, decision } of active) {
    if (reason.has(file.sha256) || (decision.as !== 'new' && decision.as !== 'part')) continue;
    const name = decision.name.trim();
    if (name.length < 1 || name.length > NAME_MAX) {
      reason.set(file.sha256, 'name');
      continue;
    }
    const key = norm(name);
    const holder = owner.get(key);
    const ownPart = decision.as === 'part' && holder === decision.depositId && freed.has(decision.depositId);
    if ((holder !== undefined && !ownPart) || claimed.has(key)) reason.set(file.sha256, 'name_taken');
    else claimed.add(key);
  }

  for (const { file, decision } of active) {
    if (reason.has(file.sha256) || decision.as !== 'fill' || decision.overwrite) continue;
    const terms = byId.get(decision.depositId)!.terms;
    const c = file.confirmation;
    if (terms && (terms.principalCents !== c.principalCents || terms.rateMilli !== c.rateMilli || terms.start !== c.start || terms.months !== c.months)) {
      reason.set(file.sha256, 'differs');
    }
  }
  for (const group of groups) {
    if (group.rest < 0) {
      for (const p of group.parts) if (!reason.has(p.key)) reason.set(p.key, 'too_much');
    } else if (group.rest === 0 && group.parts.length === 1 && !reason.has(group.parts[0]!.key)) {
      reason.set(group.parts[0]!.key, 'whole');
    }
  }

  const problems = list.flatMap((f) => (reason.has(f.sha256) ? [{ key: f.sha256, reason: reason.get(f.sha256)! }] : []));
  return { problems, splits, groups };
}

/** Prüft die vorhandenen Entscheidungen; eine fehlende ist hier kein Problem. Schreibt nichts. */
export function checkConfirmations(db: Db, files: readonly ConfirmationFile[], decisions: ConfirmationDecisions): ConfirmationCheck {
  const { problems, splits } = evaluate(db, unique(files), decisions);
  return { problems, splits };
}

/** Wirft UnresolvedConflictsError bei fehlender Entscheidung, unbekanntem Schlüssel oder einem Problem. count: übernommene Bestätigungen. */
export function confirmationOps(db: Db, files: readonly ConfirmationFile[], decisions: ConfirmationDecisions): { ops: DepositOp[]; count: number } {
  const known = new Set(files.map((f) => f.sha256));
  if (Object.keys(decisions).some((key) => !known.has(key))) throw new UnresolvedConflictsError();
  const list = unique(files);
  if (list.some((f) => decisions[f.sha256] === undefined)) throw new UnresolvedConflictsError();
  const evaluation = evaluate(db, list, decisions);
  if (evaluation.problems.length > 0) throw new UnresolvedConflictsError();

  const ops: DepositOp[] = [];
  let count = 0;
  // Aufteilungen zuerst; neue Ids laufen über alle Aufteilungen hinweg weiter.
  let nextId = nextDepositId(db);
  for (const group of evaluation.groups) {
    const parts = group.parts.map((p) => p.part);
    const split = splitOps(db, group.target.depositId, { month: group.month, parts, keepRest: group.rest > 0 }, nextId);
    ops.push(...split.ops);
    nextId += split.ids.length;
    count += parts.length;
  }
  const active = decided(list, decisions);
  for (const { file, decision } of active) {
    if (decision.as !== 'fill') continue;
    const current = getDeposit(db, decision.depositId).deposit;
    ops.push({
      type: 'saveDeposit', depositId: decision.depositId, name: current.name, terms: termsOf(file.confirmation, decision.mode),
      closedOn: current.closedOn, contractRef: file.confirmation.contractRef,
    });
    count += 1;
  }
  for (const { file, decision } of active) {
    if (decision.as !== 'new') continue;
    ops.push({
      type: 'saveDeposit', depositId: nextId, name: decision.name.trim(), terms: termsOf(file.confirmation, decision.mode),
      closedOn: null, contractRef: file.confirmation.contractRef,
    });
    nextId += 1;
    count += 1;
  }
  return { ops, count };
}
