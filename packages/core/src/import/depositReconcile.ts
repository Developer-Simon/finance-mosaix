import type { Db } from '../db/database';
import { findBankAccountByExcelName, isInterestBearing } from '../balances/bankAccounts';
import { addMonths, closeDateOf, creditsOf, monthOf, standAt } from '../deposits/calc';
import { findDepositByExcelName, listDeposits, sumStandsOf } from '../deposits/store';
import type { DepositData, DepositTerms, StandKind } from '../deposits/types';
import type { BalanceValue } from '../ledger/types';
import { keyOf, sameValue } from './balanceReconcile';
import { reconcileSum } from './depositSums';
import type { DiffAction, DiffStatus } from './reconcile';
import type { ParsedBalance, ParsedSheet } from './types';

/** Ziel eines Excel-Festgelds: vorhandenes Festgeld, neues Festgeld oder überspringen. */
export type DepositTarget =
  | { depositId: number } | { create: { name: string; terms?: DepositTerms } } | { skip: true }
  // Summenzeile: mindestens zwei Festgelder, deren Summe der Excel-Wert ist.
  | { depositIds: number[] }
  // Die Stände gehören zu einem Tagesgeld: vorhandenes Konto oder ein neues mit dem Excel-Namen.
  | { savingsAccountId: number } | { createSavings: true };
export interface DepositProposal { name: string; target: DepositTarget; source: 'saved' | 'name' | 'savings' | 'new'; sheet: string; cents: number }
/** Festgeld hinter einer Summenzeile. eligible: die Differenz darf auf diesem Festgeld landen. */
export interface SumPart { depositId: number; name: string; cents: number; eligible: boolean }
// key `deposit:<Monat>#<Name klein>`, bei missing_in_excel `deposit:<Monat>#gone:<Name klein>`.
export interface DepositDiffRow {
  key: string; name: string; depositId: number | null; status: DiffStatus;
  excel: BalanceValue | null; app: BalanceValue | null; base: BalanceValue | null;
  defaultAction: DiffAction | null; allowed: DiffAction[]; outside?: true;
  /** Veränderung zum Vormonat, die als Zins oder Ein-/Auszahlung eingeordnet werden kann, und der Vorschlag dazu. */
  diffCents?: number; suggested?: StandKind;
  /** Summenzeile: die Festgelder dahinter. depositId ist dann null. */
  parts?: SumPart[];
  /** Summenzeile: das Festgeld, dem die Differenz gehört, sofern eindeutig. */
  assign?: number | null;
}

/** Monat eines Blatts: der gewählte Monat, sonst der Blattname. */
const monthOfSheet = (sheet: ParsedSheet): string => sheet.month ?? sheet.name;

/** Schlüssel-Lookup: erst exakt, danach ohne Groß/Klein. */
function pick<T>(record: Record<string, T>, name: string): T | undefined {
  if (Object.hasOwn(record, name)) return record[name];
  const hit = Object.keys(record).find((key) => keyOf(key) === keyOf(name));
  return hit === undefined ? undefined : record[hit];
}

/**
 * Schlägt je Excel-Festgeldnamen (über alle Blätter, ohne Groß/Klein) ein Ziel vor:
 * gespeicherter Alias, sonst gleicher Name, sonst bei gleichem Namen in einer Kontostandkontrolle der Mappe
 * überspringen, sonst ein vorhandenes Tagesgeld, sonst neu anlegen.
 */
export function proposeDeposits(db: Db, sheets: ParsedSheet[]): DepositProposal[] {
  const deposits = listDeposits(db);
  const aliases = db.prepare('SELECT source_name, deposit_id FROM deposit_aliases').all() as
    { source_name: string; deposit_id: number }[];
  const balanceNames = new Set(sheets.flatMap((sheet) => (sheet.balances ?? []).map((b) => keyOf(b.name))));
  const proposals: DepositProposal[] = [];
  const seen = new Set<string>();
  for (const sheet of sheets) {
    for (const entry of sheet.deposits ?? []) {
      const key = keyOf(entry.name);
      if (seen.has(key)) continue;
      seen.add(key);
      const first = { sheet: sheet.name, cents: entry.cents };
      const hits = aliases.filter((a) => keyOf(a.source_name) === key);
      if (hits.length > 1) {
        const depositIds = hits.map((a) => a.deposit_id).sort((x, y) => x - y);
        proposals.push({ ...first, name: entry.name, target: { depositIds }, source: 'saved' });
        continue;
      }
      const alias = hits[0];
      if (alias) {
        proposals.push({ ...first, name: entry.name, target: { depositId: alias.deposit_id }, source: 'saved' });
        continue;
      }
      const named = deposits.find((d) => keyOf(d.deposit.name) === key);
      if (named) {
        proposals.push({ ...first, name: entry.name, target: { depositId: named.deposit.id }, source: 'name' });
        continue;
      }
      const account = findBankAccountByExcelName(db, entry.name);
      if (balanceNames.has(key)) {
        proposals.push({ ...first, name: entry.name, target: { skip: true }, source: 'savings' });
        continue;
      }
      if (account !== null && isInterestBearing(account)) {
        proposals.push({ ...first, name: entry.name, target: { savingsAccountId: account.id }, source: 'savings' });
        continue;
      }
      proposals.push({ ...first, name: entry.name, target: { create: { name: entry.name.trim() } }, source: 'new' });
    }
  }
  return proposals;
}

/** Ziele je Excel-Name: angefragte Ziele haben Vorrang, sonst vorgeschlagene. */
export function resolveDepositTargets(
  db: Db, sheets: ParsedSheet[], requested: Record<string, DepositTarget> = {},
): Record<string, DepositTarget> {
  const targets: Record<string, DepositTarget> = {};
  for (const proposal of proposeDeposits(db, sheets)) {
    targets[proposal.name] = pick(requested, proposal.name) ?? proposal.target;
  }
  return targets;
}

/** Festgeld hinter einem Excel-Namen: id für den Vergleich, depositId nur bei vorhandenem Festgeld. */
type Identity = { id: string; depositId: number | null; name: string };

/**
 * Abgleich der Festgeld-Blöcke. Zeilen je Blattname; die Blätter tragen ihren gewählten Monat.
 * Fehlt ein Festgeld ab einem Monat in allen folgenden Blättern mit Block, gibt es eine Zeile `missing_in_excel`.
 */
export function reconcileDeposits(
  db: Db, sheets: ParsedSheet[], targets: Record<string, DepositTarget>,
): Map<string, DepositDiffRow[]> {
  const deposits = listDeposits(db);
  const byId = new Map<number, DepositData>(deposits.map((d) => [d.deposit.id, d]));
  const defaults = resolveDepositTargets(db, sheets);
  const targetOf = (name: string): DepositTarget => pick(targets, name) ?? pick(defaults, name) ?? { skip: true };

  const result = new Map<string, DepositDiffRow[]>();
  for (const sheet of sheets) result.set(sheet.name, []);

  const blocks = sheets
    .filter((sheet) => sheet.deposits !== null)
    .sort((a, b) => (monthOfSheet(a) < monthOfSheet(b) ? -1 : monthOfSheet(a) > monthOfSheet(b) ? 1 : 0));

  // Identität je Eintrag; übersprungene Namen gelten als vorhanden, wenn sie zu einem Festgeld gehören.
  const identityOf = (name: string): Identity | null => {
    const target = targetOf(name);
    if ('depositIds' in target) return { id: `sum:${keyOf(name)}`, depositId: null, name };
    if ('depositId' in target) return { id: `id:${target.depositId}`, depositId: target.depositId, name };
    if ('create' in target) return { id: `new:${keyOf(name)}`, depositId: null, name: target.create.name };
    const deposit = findDepositByExcelName(db, name);
    return deposit ? { id: `id:${deposit.id}`, depositId: deposit.id, name: deposit.name } : null;
  };

  // Je Block: Identität → Eintrag.
  const presentAt = blocks.map((sheet) => {
    const map = new Map<string, { identity: Identity; entry: ParsedBalance }>();
    for (const entry of sheet.deposits ?? []) {
      const identity = identityOf(entry.name);
      if (identity !== null && !map.has(identity.id)) map.set(identity.id, { identity, entry });
    }
    return map;
  });

  // Zeilen je Eintrag.
  blocks.forEach((sheet, index) => {
    const month = monthOfSheet(sheet);
    const rowsOfSheet = result.get(sheet.name)!;
    for (const entry of sheet.deposits ?? []) {
      const target = targetOf(entry.name);
      if ('depositIds' in target) {
        // Festgelder mit eigener Zeile in diesem Blatt zählen nicht zur Summe.
        const own = new Set([...presentAt[index]!.values()].flatMap(({ identity }) => (identity.depositId === null ? [] : [identity.depositId])));
        const members = target.depositIds.filter((id) => !own.has(id))
          .flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
        const last = sumStandsOf(db, entry.name).get(month) ?? null;
        const E: BalanceValue = { cents: entry.cents, expression: entry.expression };
        rowsOfSheet.push(reconcileSum({ key: `deposit:${month}#${keyOf(entry.name)}`, name: entry.name, month, excel: E, members, last }));
        continue;
      }
      if (!('depositId' in target) && !('create' in target)) continue;
      const E: BalanceValue = { cents: entry.cents, expression: entry.expression };
      const key = `deposit:${month}#${keyOf(entry.name)}`;
      const data = 'depositId' in target ? byId.get(target.depositId) : undefined;
      // Stand des Vormonats: aus diesem Import, sonst aus der App.
      const prevMonth = monthOf(addMonths(`${month}-01`, -1));
      const identity = identityOf(entry.name)!;
      const earlier = blocks.slice(0, index).findIndex((b) => monthOfSheet(b) === prevMonth);
      const prev = (earlier >= 0 ? presentAt[earlier]!.get(identity.id)?.entry.cents : undefined)
        ?? (data ? standAt(data, prevMonth).cents : 0);
      const terms = data ? data.deposit.terms : 'create' in target ? target.create.terms ?? null : null;
      const single: DepositDiffRow = data === undefined
        ? {
          key, name: entry.name, depositId: null, status: 'new', excel: E, app: null, base: null,
          defaultAction: 'add', allowed: ['add', 'skip'],
        }
        : { key, name: entry.name, depositId: data.deposit.id, ...compare(data, month, E) };
      // Ein geteilter Name, der auf ein Festgeld geschrumpft ist: der Excel-Wert der Summe ist eine Frage.
      const row: DepositDiffRow = single.status === 'excel_changed' && sumStandsOf(db, entry.name).size > 0
        ? { ...single, status: 'conflict', defaultAction: null, allowed: ['take_excel', 'keep_app'] }
        : single;
      rowsOfSheet.push({ ...row, ...classify(row, prev, month, terms) });
    }
  });

  // Summen, deren Name in einem Block steht: die offenen Festgelder dahinter.
  const sums = new Map<string, { identity: Identity; members: DepositData[] }>();
  const summedIds = new Set<number>();
  for (const sheet of blocks) {
    for (const entry of sheet.deposits ?? []) {
      const target = targetOf(entry.name);
      if (!('depositIds' in target)) continue;
      target.depositIds.forEach((id) => summedIds.add(id));
      const id = `sum:${keyOf(entry.name)}`;
      if (sums.has(id)) continue;
      const members = target.depositIds.flatMap((depositId) => {
        const data = byId.get(depositId);
        return data !== undefined && closeDateOf(data) === null ? [data] : [];
      });
      sums.set(id, { identity: { id, depositId: null, name: entry.name }, members });
    }
  }

  // Ohne Summenzeile im Block: jede Gruppe gemeinsamer Aliase (mindestens zwei Ziele) ist trotzdem eine Summe.
  const groups = new Map<string, { name: string; ids: number[] }>();
  const aliasRows = db.prepare('SELECT source_name, deposit_id FROM deposit_aliases ORDER BY source_name, deposit_id')
    .all() as { source_name: string; deposit_id: number }[];
  for (const alias of aliasRows) {
    const key = keyOf(alias.source_name);
    const group = groups.get(key) ?? { name: alias.source_name, ids: [] };
    group.ids.push(alias.deposit_id);
    groups.set(key, group);
  }
  for (const [key, group] of groups) {
    if (group.ids.length < 2) continue;
    group.ids.forEach((id) => summedIds.add(id));
    const id = `sum:${key}`;
    if (sums.has(id)) continue;
    const members = group.ids.flatMap((depositId) => {
      const data = byId.get(depositId);
      return data !== undefined && closeDateOf(data) === null ? [data] : [];
    });
    sums.set(id, { identity: { id, depositId: null, name: group.name }, members });
  }

  // Fehlt in Excel: je Festgeld einmal, ab dem ersten Monat, der in allen folgenden Blöcken fehlt.
  // Eine Summe ist eine Frage für alle ihre Teile.
  const candidates = new Map<string, { identity: Identity; data: DepositData | null; members?: DepositData[] }>();
  for (const data of deposits) {
    if (closeDateOf(data) !== null || summedIds.has(data.deposit.id)) continue;
    const id = `id:${data.deposit.id}`;
    candidates.set(id, { identity: { id, depositId: data.deposit.id, name: data.deposit.name }, data });
  }
  for (const sum of sums.values()) {
    if (sum.members.length > 0) candidates.set(sum.identity.id, { identity: sum.identity, data: null, members: sum.members });
  }
  for (const sheet of blocks) {
    for (const entry of sheet.deposits ?? []) {
      const identity = identityOf(entry.name);
      if (identity === null || !identity.id.startsWith('new:')) continue;
      candidates.set(identity.id, { identity, data: null });
    }
  }
  for (const { identity, data, members: allMembers } of candidates.values()) {
    const presence = presentAt.map((map) => map.has(identity.id));
    const last = presence.lastIndexOf(true);
    const gone = last + 1;
    if (gone >= blocks.length) continue;
    // Festgelder mit eigener Zeile ab dem fehlenden Monat gehören nicht zur fehlenden Summe.
    const members = allMembers?.filter((d) => !presentAt.slice(gone).some((map) => map.has(`id:${d.deposit.id}`)));
    if (allMembers !== undefined && members!.length === 0) continue;
    const goneMonth = monthOfSheet(blocks[gone]!);
    const lastEntry = last >= 0 ? presentAt[last]!.get(identity.id)!.entry : null;
    const owners = members ?? (data ? [data] : []);
    const app: BalanceValue = lastEntry !== null
      ? { cents: lastEntry.cents, expression: lastEntry.expression }
      : { cents: owners.reduce((total, d) => total + standAt(d, goneMonth).cents, 0), expression: null };
    if (app.cents === 0) continue;
    const parts = members?.map((d) => ({
      depositId: d.deposit.id, name: d.deposit.name, cents: standAt(d, goneMonth).cents, eligible: false,
    }));
    result.get(blocks[gone]!.name)!.push({
      key: `deposit:${goneMonth}#gone:${keyOf(identity.name)}`, name: identity.name, depositId: identity.depositId,
      status: 'missing_in_excel', excel: null, app, base: null, defaultAction: 'keep', allowed: ['keep', 'end'],
      ...(parts ? { parts } : {}),
    });
  }
  return result;
}

/** Einordnung nur für Zeilen, die einen geänderten Stand schreiben können. */
function classify(
  row: DepositDiffRow, prev: number, month: string, terms: DepositTerms | null,
): Pick<DepositDiffRow, 'diffCents' | 'suggested'> {
  if (row.status !== 'new' && row.status !== 'excel_changed' && row.status !== 'conflict') return {};
  const diff = row.excel!.cents - prev;
  if (prev === 0 || diff === 0 || row.excel!.cents === 0) return {};
  const credit = terms !== null && creditsOf(terms).some((c) => monthOf(c.date) === month);
  // Ohne Gutschrift laut Vertrag gilt ein kleiner Zuwachs (bis 8 %) als Zins.
  const interest = diff > 0 && (credit || diff * 100 <= prev * 8);
  return { diffCents: diff, suggested: interest ? 'interest' : 'flow' };
}

/** Vergleich eines Excel-Werts mit einem bestehenden Festgeld im Monat. */
function compare(
  data: DepositData, month: string, E: BalanceValue,
): Pick<DepositDiffRow, 'status' | 'excel' | 'app' | 'base' | 'defaultAction' | 'allowed' | 'outside'> {
  const { terms } = data.deposit;
  const close = closeDateOf(data);
  const stand = data.stands.find((s) => s.month === month);
  const real = stand?.value ?? null;
  const computed = standAt(data, month);
  const computedValue: BalanceValue = { cents: computed.cents, expression: computed.expression };
  const outside = (terms !== null && month < monthOf(terms.start)) || (close !== null && month >= monthOf(close));

  if (outside) {
    if (E.cents === 0) {
      return { status: 'unchanged', excel: E, app: computedValue, base: null, defaultAction: 'take_excel', allowed: ['take_excel'] };
    }
    return {
      status: 'app_changed', excel: E, app: computedValue, base: null, defaultAction: 'keep_app', allowed: ['keep_app'], outside: true,
    };
  }
  if (terms === null && !data.stands.some((s) => s.value !== null && s.month <= month)) {
    return { status: 'new', excel: E, app: null, base: null, defaultAction: 'add', allowed: ['add', 'skip'] };
  }
  if (real !== null) {
    // Echter Stand wie bei Bankkonto-Kontoständen: Dreiwege-Vergleich mit dem Excel-Wert vom letzten Import.
    const last = stand?.excel ?? null;
    if (last === null) {
      const same = sameValue(E, real);
      return {
        status: same ? 'unchanged' : 'conflict', excel: E, app: real, base: null,
        defaultAction: same ? 'take_excel' : null, allowed: same ? ['take_excel'] : ['take_excel', 'keep_app'],
      };
    }
    if (sameValue(E, real)) return { status: 'unchanged', excel: E, app: real, base: last, defaultAction: 'take_excel', allowed: ['take_excel'] };
    if (sameValue(real, last)) {
      return { status: 'excel_changed', excel: E, app: real, base: last, defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'] };
    }
    if (sameValue(E, last)) {
      return { status: 'app_changed', excel: E, app: real, base: last, defaultAction: 'keep_app', allowed: ['keep_app', 'take_excel'] };
    }
    return { status: 'conflict', excel: E, app: real, base: last, defaultAction: null, allowed: ['take_excel', 'keep_app'] };
  }
  // Berechneter Stand: Excel gewinnt, sofern die App nicht schon einen Excel-Wert behalten hat.
  const last = stand?.excel ?? null;
  if (E.cents === computedValue.cents) {
    return { status: 'unchanged', excel: E, app: computedValue, base: last, defaultAction: 'take_excel', allowed: ['take_excel'] };
  }
  if (last !== null && sameValue(E, last)) {
    return { status: 'app_changed', excel: E, app: computedValue, base: last, defaultAction: 'keep_app', allowed: ['keep_app', 'take_excel'] };
  }
  return { status: 'excel_changed', excel: E, app: computedValue, base: last, defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'] };
}
