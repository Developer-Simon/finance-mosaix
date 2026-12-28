import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { createAccount } from '../src/ledger/accounts';
import { LedgerHistory } from '../src/ledger/history';
import { getDeposit, listDeposits, depositsByExcelName } from '../src/deposits/store';
import { linkBooking } from '../src/deposits/actions';
import { UnresolvedConflictsError } from '../src/errors';
import {
  checkConfirmations, confirmationOps, planConfirmations,
  type ConfirmationDecision, type ConfirmationDecisions, type ConfirmationFile,
} from '../src/statements/confirmations';
import type { DepositTerms } from '../src/deposits/types';

const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-confirmations-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  return db;
};

let db: Db;
let h: LedgerHistory;
let account: number;

beforeEach(() => {
  db = freshDb();
  h = new LedgerHistory(db);
  account = createAccount(db, 'Giro').id;
});

/** Legt eine Buchung ohne Kategorie an und gibt ihre Id zurück. */
const book = (date: string, cents: number, text: string): number =>
  h.apply([{ type: 'create', input: { date, accountId: account, text, lines: [{ categoryId: null, amountCents: cents }] } }]).created[0]!;

const T = (principalCents: number, start = '2025-06-01', months = 24): DepositTerms =>
  ({ principalCents, rateMilli: 2750, start, months, mode: 'end' });

const save = (depositId: number, name: string, terms: DepositTerms | null = null) =>
  h.apply([{ type: 'saveDeposit', depositId, name, terms, closedOn: null }]);

const conf = (n: number, over: Partial<ConfirmationFile['confirmation']> = {}): ConfirmationFile => ({
  sha256: `sha${n}`,
  confirmation: { bank: 'Beispiel Bank', contractRef: `FDA_${n}`, principalCents: 1_000_000, rateMilli: 3100, months: 60, start: '2025-06-01', maturity: '2030-06-01', ...over },
});
const stand = (depositId: number, month: string, cents: number) =>
  h.apply([{ type: 'setDepositStand', depositId, month, value: { cents, expression: null }, source: 'excel', excel: { cents, expression: null } }]);
const run = (files: ConfirmationFile[], decisions: ConfirmationDecisions) => h.apply(confirmationOps(db, files, decisions).ops);
const reasons = (files: ConfirmationFile[], decisions: ConfirmationDecisions) => checkConfirmations(db, files, decisions).problems.map((p) => p.reason);
const part = (depositId: number, name: string): ConfirmationDecision => ({ as: 'part', depositId, name, mode: 'end' });
const fill = (depositId: number, overwrite?: boolean): ConfirmationDecision => ({ as: 'fill', depositId, mode: 'compound', overwrite });

test('suggests a new deposit; the interest mode is only preset up to 12 months', () => {
  const plan = planConfirmations(db, [conf(1), conf(2, { months: 12, maturity: '2026-06-02' }), conf(3)]);
  expect(plan.items).toMatchObject([
    { key: 'sha1', name: 'Beispiel Bank 60 Monate', mode: null, preset: { as: 'new' }, maturity: '2030-06-01', printedMaturity: null, known: null },
    { name: 'Beispiel Bank 12 Monate', mode: 'end', maturity: '2026-06-01', printedMaturity: '2026-06-02' },
    { name: 'Beispiel Bank 60 Monate 06/2030' },
  ]);
  expect(JSON.stringify(plan)).not.toContain('FDA_');
});

test('presets the one deposit that fits by terms or by stand', () => {
  save(1, 'Alt', T(1_000_000, '2025-06-01', 60));
  expect(planConfirmations(db, [conf(1)]).items[0]!.preset).toEqual({ as: 'fill', depositId: 1 });
  save(2, 'Ohne Daten'); stand(2, '2025-07', 700_000);
  expect(planConfirmations(db, [conf(2, { principalCents: 700_000 })]).items[0]!.preset).toEqual({ as: 'fill', depositId: 2 });
  save(3, 'Auch ohne'); stand(3, '2025-07', 700_000);
  expect(planConfirmations(db, [conf(2, { principalCents: 700_000 })]).items[0]!.preset).toEqual({ as: 'new' });
});

test('two confirmations never take the same deposit', () => {
  save(1, 'Ohne Daten'); stand(1, '2025-07', 1_000_000);
  const files = [conf(1), conf(2)];
  expect(planConfirmations(db, files).items.map((i) => i.preset.as)).toEqual(['new', 'new']);
  expect(reasons(files, { sha1: fill(1), sha2: fill(1) })).toEqual(['target_twice', 'target_twice']);
  expect(reasons(files, { sha1: fill(1), sha2: part(1, 'X') })).toEqual(['target_twice', 'target_twice']);
});

test('a known contract can only be skipped', () => {
  run([conf(1)], { sha1: { as: 'new', name: 'A', mode: 'end' } });
  expect(planConfirmations(db, [conf(1)])).toMatchObject({ items: [{ known: 'A', preset: { as: 'skip' } }], targets: [] });
  expect(reasons([conf(1)], { sha1: { as: 'new', name: 'B', mode: 'end' } })).toEqual(['known']);
  expect(confirmationOps(db, [conf(1)], { sha1: { as: 'skip' } })).toEqual({ ops: [], count: 0 });
  h.undo();
  expect(planConfirmations(db, [conf(1)]).items[0]!.known).toBeNull();
});

test('filling keeps name, stands and links, and overwrites only on request', () => {
  save(1, 'Mein Geld', T(900_000, '2025-06-01', 60)); stand(1, '2025-07', 1_000_000);
  const tx = book('2025-06-01', -900_000, 'Anlage'); linkBooking(db, h, 1, tx, 'open');
  expect(reasons([conf(1)], { sha1: fill(1) })).toEqual(['differs']);
  const before = getDeposit(db, 1);
  run([conf(1)], { sha1: fill(1, true) });
  const after = getDeposit(db, 1);
  expect(after.deposit).toMatchObject({ name: 'Mein Geld', terms: { principalCents: 1_000_000, rateMilli: 3100, mode: 'compound' } });
  expect([after.stands, after.links]).toEqual([before.stands, before.links]);
});

test('savings plans are no target', () => {
  save(1, 'Bauspar', { principalCents: 0, rateMilli: 100, start: '2025-01-01', months: 0, mode: 'compound', saving: { cents: 100, everyMonths: 1 } });
  expect(planConfirmations(db, [conf(1)]).targets).toEqual([]);
  expect(reasons([conf(1)], { sha1: fill(1, true) })).toEqual(['target_gone']);
});

test('several parts of one sum are one split, and a later one splits the rest again', () => {
  save(1, 'Raisin'); stand(1, '2025-12', 3_000_000);
  const two = [conf(1), conf(2, { principalCents: 1_500_000 })];
  const both = { sha1: part(1, 'A'), sha2: part(1, 'B') };
  expect(checkConfirmations(db, two, both)).toMatchObject({ problems: [], splits: [{ depositId: 1, name: 'Raisin', standCents: 3_000_000, partsCents: 2_500_000, restCents: 500_000 }] });
  run(two, both);
  expect(listDeposits(db).map((d) => d.deposit.name).sort()).toEqual(['A', 'B', 'Raisin']);
  const rest = listDeposits(db).find((d) => d.deposit.name === 'Raisin')!.deposit.id;
  run([conf(3, { principalCents: 200_000 })], { sha3: part(rest, 'C') });
  expect(depositsByExcelName(db, 'Raisin').map((d) => d.name).sort()).toEqual(['A', 'B', 'C', 'Raisin']);
  h.undo(); h.undo();
  expect(listDeposits(db)).toHaveLength(1);
});

test('parts must fit into the sum', () => {
  save(1, 'Raisin'); stand(1, '2025-12', 1_000_000);
  expect(reasons([conf(1)], { sha1: part(1, 'A') })).toEqual(['whole']);
  expect(reasons([conf(1, { principalCents: 1_000_001 })], { sha1: part(1, 'A') })).toEqual(['too_much']);
});

test('a contract younger than the last stand takes nothing from the rest', () => {
  save(1, 'Raisin'); stand(1, '2025-12', 3_000_000);
  const files = [conf(1, { start: '2026-02-01', maturity: '2031-02-01' })];
  expect(checkConfirmations(db, files, { sha1: part(1, 'A') }).splits).toMatchObject([{ partsCents: 0, restCents: 3_000_000 }]);
});

test('names are checked before anything is written', () => {
  save(1, 'Vergeben');
  const as = (name: string): ConfirmationDecision => ({ as: 'new', name, mode: 'end' });
  expect(reasons([conf(1)], { sha1: as(' vergeben ') })).toEqual(['name_taken']);
  expect(reasons([conf(1), conf(2)], { sha1: as('X'), sha2: as('x') })).toEqual(['name_taken']);
  expect(reasons([conf(1)], { sha1: as(' ') })).toEqual(['name']);
  expect(() => confirmationOps(db, [conf(1)], {})).toThrow(UnresolvedConflictsError);
  expect(() => confirmationOps(db, [conf(1)], { sha1: { as: 'skip' }, fremd: { as: 'skip' } })).toThrow(UnresolvedConflictsError);
});
