import { describe, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts.ts';
import { NotFoundError } from '../src/errors.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { createTransaction } from '../src/ledger/transactions.ts';
import { groupCheck } from '../src/statements/groups.ts';
import { planStatements, type StatementPlan } from '../src/statements/plan.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

const GIRO = 'DE89370400440532013000';
const TAGESGELD = 'DE62370400440532013001';

// Auszugsbuchung mit Standardwerten (Bäckerei am 5. März, Giro).
function line(over: Partial<StatementLine> = {}): StatementLine {
  return {
    bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -350, counterparty: 'Bäckerei',
    counterpartyIban: null, operation: 'Kartenzahlung', purpose: 'Kaffee', rawText: 'KARTENZAHLUNG KAFFEE',
    ...over,
  };
}

// Ein neues Buchungskonto je Auszug, wie beim ersten Import.
function choicesFor(db: ReturnType<typeof freshDb>, files: StatementFile[]): AccountChoices {
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: p.account ?? 'new:Bank' };
  }
  return choices;
}

// Girokonto mit Buchungskonto und Bankkonto, dazu die gegebene Zahl an Zeilen.
function girokonto(db: ReturnType<typeof freshDb>): number {
  const ledger = createAccount(db, 'Girokonto');
  createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
  return ledger.id;
}

describe('Zeilen im Import zusammenrechnen prüfen', () => {
  test('lines of two statements of one account can form a group', () => {
    const db = freshDb();
    girokonto(db);
    const files = [
      statementFile('eins.pdf', [account({ iban: GIRO, lines: [line({ cents: -100, purpose: 'Brot' })] })]),
      statementFile('zwei.pdf', [account({ iban: GIRO, lines: [line({ cents: -250, purpose: 'Kuchen' })] })]),
    ];
    const plan = planStatements(db, files, {});
    const keys = plan.statements.flatMap((s) => s.rows.map((r) => r.key));
    expect(keys).toHaveLength(2);
    expect(groupCheck(db, plan, keys).block).toBeNull();
  });

  test('candidates need the same account, month and sum', () => {
    const db = freshDb();
    const accountId = girokonto(db);
    // Passende Buchung: März, Konto und Summe -350 stimmen.
    const hand = createTransaction(db, {
      date: '2025-03-05', accountId, text: 'Bäckerei', lines: [{ categoryId: null, amountCents: -350 }],
    });
    // Korrektur mit gleicher Summe zählt nicht.
    createTransaction(db, {
      date: '2025-03-05', accountId, text: 'Korrektur', isCorrection: true, lines: [{ categoryId: null, amountCents: -350 }],
    });
    // Andere Summe und anderer Monat zählen nicht.
    createTransaction(db, { date: '2025-03-05', accountId, text: 'Zu teuer', lines: [{ categoryId: null, amountCents: -300 }] });
    createTransaction(db, { date: '2025-02-10', accountId, text: 'Februar', lines: [{ categoryId: null, amountCents: -350 }] });

    const files = [statementFile('maerz.pdf', [account({
      iban: GIRO,
      lines: [line({ cents: -100, purpose: 'Brot' }), line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen' })],
    })])];
    const plan = planStatements(db, files, {});
    const keys = plan.statements[0]!.rows.map((r) => r.key);
    const result = groupCheck(db, plan, keys);
    expect(result.block).toBeNull();
    expect(result.candidates.map((c) => c.transactionId)).toEqual([hand.id]);
  });

  test('a new account has no candidates', () => {
    const db = freshDb();
    const files = [statementFile('neu.pdf', [account({
      iban: GIRO,
      lines: [line({ cents: -100, purpose: 'Brot' }), line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen' })],
    })])];
    const plan = planStatements(db, files, choicesFor(db, files));
    const st = plan.statements[0]!;
    expect(typeof st.account).toBe('string');
    const keys = st.rows.map((r) => r.key);
    const result = groupCheck(db, plan, keys);
    expect(result.block).toBeNull();
    expect(result.candidates).toEqual([]);
  });

  test('a dissolved transfer can join, a transfer cannot', () => {
    const db = freshDb();
    girokonto(db);
    const files = [statementFile('maerz.pdf', [account({
      iban: GIRO,
      lines: [line({ cents: -100, purpose: 'Brot' }), line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen' })],
    })])];
    const plan = planStatements(db, files, {});
    const [a, b] = plan.statements[0]!.rows;
    // Gegenpartei gesetzt: Die Zeile ist ein Übertrag.
    a!.partner = TAGESGELD;
    expect(groupCheck(db, plan, [a!.key, b!.key]).block).toBe('transfer');
    // Die Entscheidung löst den Übertrag auf: Die Zeile darf mitrechnen.
    expect(groupCheck(db, plan, [a!.key, b!.key], { [a!.key]: { partner: null } }).block).toBeNull();
  });

  test('two accounts, two months and a single line are blocked', () => {
    // Zwei Konten: Giro und Tagesgeld, je eine Zeile.
    const db = freshDb();
    girokonto(db);
    const savings = createAccount(db, 'Tagesgeld');
    createBankAccount(db, { name: 'Tagesgeld', iban: TAGESGELD, accountId: savings.id });
    const twoAccounts = [
      statementFile('giro.pdf', [account({ iban: GIRO, lines: [line({ cents: -100 })] })]),
      statementFile('savings.pdf', [account({ iban: TAGESGELD, name: 'Tagesgeld', kind: 'savings', lines: [line({ cents: -250 })] })]),
    ];
    const planAccounts = planStatements(db, twoAccounts, {});
    const keysAccounts = planAccounts.statements.flatMap((s) => s.rows.map((r) => r.key));
    expect(groupCheck(db, planAccounts, keysAccounts).block).toBe('account');

    // Zwei Monate: Februar und März auf einem Konto.
    const db2 = freshDb();
    girokonto(db2);
    const twoMonths = [statementFile('feb-maerz.pdf', [account({
      iban: GIRO,
      from: '2025-02-01',
      to: '2025-03-31',
      lines: [line({ cents: -100, bookingDate: '2025-02-28', valueDate: '2025-02-28' }), line({ cents: -250 })],
    })])];
    const planMonths = planStatements(db2, twoMonths, {});
    const keysMonths = planMonths.statements[0]!.rows.map((r) => r.key);
    expect(groupCheck(db2, planMonths, keysMonths).block).toBe('month');

    // Eine einzelne Zeile ist keine Gruppe.
    const single = planMonths.statements[0]!.rows[0]!.key;
    const result = groupCheck(db2, planMonths, [single]);
    expect(result.block).toBe('too_few');
    expect(result.candidates).toEqual([]);
  });

  test('an unknown key throws', () => {
    const db = freshDb();
    girokonto(db);
    const plan: StatementPlan = planStatements(db, [statementFile('leer.pdf', [account({ iban: GIRO, lines: [] })])], {});
    expect(() => groupCheck(db, plan, ['unbekannt'])).toThrow(NotFoundError);
  });
});
