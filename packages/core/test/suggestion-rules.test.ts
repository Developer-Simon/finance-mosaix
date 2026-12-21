import { beforeEach, describe, expect, test } from 'vitest';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory } from '../src/ledger/categories.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { createTransaction } from '../src/ledger/transactions.ts';
import { DuplicateNameError, InvalidRuleError, NotFoundError } from '../src/errors.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import { planStatements } from '../src/statements/plan.ts';
import type { StatementLine } from '../src/statements/types.ts';
import {
  createSuggestionRule, deleteSuggestionRule, disableParty, listSuggestionRules, updateSuggestionRule,
} from '../src/suggestions/rules.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const IBAN = 'DE89370400440532013000';

// Kontoauszug mit Gegenparteien; jede Zeile bekommt die Kategorie aus `categories`.
function commitParties(db: Db, ledgerId: number, parties: { name: string; cents: number; categoryId: number }[], month = '2025-03'): void {
  const date = `${month}-03`;
  const lines: StatementLine[] = parties.map((p, i) => ({
    bookingDate: date, valueDate: date, cents: p.cents, counterparty: p.name, counterpartyIban: null,
    operation: 'Kartenzahlung', purpose: '', rawText: `${p.name} ${i}`,
  }));
  const files: StatementFile[] = [statementFile('auszug.pdf', [account({ iban: IBAN, lines, from: `${month}-01`, to: `${month}-28` })])];
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) choices[p.iban] = { bank: p.bank, account: ledgerId };
  const plan = planStatements(db, files, choices);
  const decisions: Record<string, RowDecision> = {};
  plan.statements.flatMap((st) => st.rows).forEach((row, i) => {
    decisions[row.key] = { categoryId: parties[i]!.categoryId };
  });
  commitStatements(db, new LedgerHistory(db), () => 'backup.db', { files, accounts: choices, decisions });
}

let db: Db;
let category: number;
beforeEach(() => {
  db = freshDb();
  category = createCategory(db, { name: 'Lebensmittel Test', parentId: null, kind: 'expense' }).id;
});

describe('Vorschlagsregeln', () => {
  test('creates, updates and deletes a rule', () => {
    const rule = createSuggestionRule(db, { kind: 'contains', pattern: 'Rewe', text: null, categoryId: category });
    expect(rule).toMatchObject({ kind: 'contains', pattern: 'Rewe', text: null, categoryId: category });
    expect(listSuggestionRules(db).rules).toEqual([rule]);

    const updated = updateSuggestionRule(db, rule.id, { kind: 'contains', pattern: 'Edeka', text: 'Einkauf EDEKA', categoryId: null });
    expect(updated).toMatchObject({ id: rule.id, pattern: 'Edeka', text: 'Einkauf EDEKA', categoryId: null });

    deleteSuggestionRule(db, rule.id);
    expect(listSuggestionRules(db).rules).toEqual([]);
  });

  test('a rule needs a pattern and a text or a category', () => {
    expect(() => createSuggestionRule(db, { kind: 'contains', pattern: '  ', text: 'x', categoryId: null })).toThrow(InvalidRuleError);
    expect(() => createSuggestionRule(db, { kind: 'contains', pattern: '***', text: 'x', categoryId: null })).toThrow(InvalidRuleError);
    expect(() => createSuggestionRule(db, { kind: 'contains', pattern: 'Rewe', text: null, categoryId: null })).toThrow(InvalidRuleError);
    expect(() => createSuggestionRule(db, { kind: 'contains', pattern: 'Rewe', text: null, categoryId: 999999 })).toThrow(NotFoundError);
  });

  test('an exact rule needs a key, a contains rule only words', () => {
    expect(() => createSuggestionRule(db, { kind: 'exact', pattern: '1&1', text: 'x', categoryId: null })).toThrow(InvalidRuleError);
    expect(() => createSuggestionRule(db, { kind: 'exact', pattern: 'Lastschrift', text: 'x', categoryId: null })).toThrow(InvalidRuleError);
    expect(createSuggestionRule(db, { kind: 'contains', pattern: '1&1', text: 'x', categoryId: null })).toMatchObject({ pattern: '1&1' });
    expect(createSuggestionRule(db, { kind: 'contains', pattern: 'Lastschrift', text: 'x', categoryId: null })).toMatchObject({ pattern: 'Lastschrift' });
  });

  test('the same pattern twice is a duplicate', () => {
    createSuggestionRule(db, { kind: 'exact', pattern: 'Rewe', text: 'x', categoryId: null });
    expect(() => createSuggestionRule(db, { kind: 'exact', pattern: 'REWE', text: 'y', categoryId: null })).toThrow(DuplicateNameError);
  });

  test('learned entries are sorted by count and hidden by an exact rule or when disabled', () => {
    const giro = createAccount(db, 'Giro').id;
    commitParties(db, giro, [
      { name: 'REWE', cents: -100, categoryId: category },
      { name: 'EDEKA', cents: -200, categoryId: category },
    ], '2025-01');
    commitParties(db, giro, [
      { name: 'REWE', cents: -300, categoryId: category },
      { name: 'ALDI', cents: -400, categoryId: category },
    ], '2025-02');
    commitParties(db, giro, [{ name: 'REWE', cents: -500, categoryId: category }], '2025-03');

    expect(listSuggestionRules(db).learned.map((e) => [e.key, e.count])).toEqual([['REWE', 3], ['ALDI', 1], ['EDEKA', 1]]);

    createSuggestionRule(db, { kind: 'exact', pattern: 'ALDI', text: 'Discounter', categoryId: null });
    expect(listSuggestionRules(db).learned.map((e) => e.key)).toEqual(['REWE', 'EDEKA']);

    disableParty(db, 'REWE');
    expect(listSuggestionRules(db).learned.map((e) => e.key)).toEqual(['EDEKA']);
  });

  test('disabling twice gives one entry, deleting it enables the party again', () => {
    const giro = createAccount(db, 'Giro').id;
    commitParties(db, giro, [{ name: 'REWE', cents: -100, categoryId: category }]);

    const first = disableParty(db, 'REWE');
    const second = disableParty(db, 'REWE');
    expect(second).toEqual(first);
    expect(listSuggestionRules(db).disabled).toEqual([{ id: first.id, key: 'REWE' }]);
    expect(listSuggestionRules(db).learned).toEqual([]);

    deleteSuggestionRule(db, first.id);
    expect(listSuggestionRules(db).disabled).toEqual([]);
    expect(listSuggestionRules(db).learned.map((e) => e.key)).toEqual(['REWE']);
  });
});
