import { describe, expect, test } from 'vitest';
import { attachRows } from '../src/assistant/attach.ts';
import { NotFoundError } from '../src/errors.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { planStatements, type StatementPlan } from '../src/statements/plan.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { disableParty } from '../src/suggestions/rules.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

const GIRO = 'DE89370400440532013000';

// Eine Auszugsbuchung mit Standardwerten (Kaffee am 5. März).
function line(over: Partial<StatementLine> = {}): StatementLine {
  return {
    bookingDate: '2025-03-05', valueDate: '2025-03-06', cents: -350, counterparty: 'Bäckerei',
    counterpartyIban: null, operation: 'Kartenzahlung', purpose: 'Kaffee', rawText: 'KARTENZAHLUNG KAFFEE',
    ...over,
  };
}

// Auswahl für alle nicht festen IBANs: neues Bankkonto, Buchungskonto wie vorgeschlagen.
function choicesFor(db: ReturnType<typeof freshDb>, files: StatementFile[]): AccountChoices {
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: p.account ?? 'new:Bank' };
  }
  return choices;
}

function planOf(db: ReturnType<typeof freshDb>, files: StatementFile[], choices = choicesFor(db, files)): StatementPlan {
  return planStatements(db, files, choices);
}

describe('attachRows', () => {
  test('rows follow the plan order and a repeated key is attached once', () => {
    const db = freshDb();
    const files = [statementFile('a.pdf', [account({
      iban: GIRO,
      lines: [line({ counterparty: 'Bäckerei' }), line({ counterparty: 'Kiosk', cents: -120, bookingDate: '2025-03-07' })],
    })])];
    const plan = planOf(db, files);
    const [first, second] = plan.statements[0]!.rows.map((r) => r.key);
    const attached = attachRows(db, plan, files, [second!, first!, second!]);
    expect(attached.map((r) => r.key)).toEqual([first, second]);
  });

  test('an unknown key throws NotFoundError without the key in the message', () => {
    const db = freshDb();
    const files = [statementFile('a.pdf', [account({ iban: GIRO, lines: [line()] })])];
    const plan = planOf(db, files);
    const unknown = `${GIRO}|nicht-vorhanden|9`;
    let error: unknown;
    try {
      attachRows(db, plan, files, [unknown]);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).not.toContain('DE89');
    expect((error as Error).message).not.toContain(unknown);
  });

  test('rows of a disabled counterparty are left out', () => {
    const db = freshDb();
    disableParty(db, 'Bäckerei');
    const files = [statementFile('a.pdf', [account({
      iban: GIRO,
      lines: [line({ counterparty: 'Bäckerei' }), line({ counterparty: 'Kiosk', cents: -120, bookingDate: '2025-03-07' })],
    })])];
    const plan = planOf(db, files);
    const keys = plan.statements[0]!.rows.map((r) => r.key);
    const attached = attachRows(db, plan, files, keys);
    expect(attached.map((r) => r.counterparty)).toEqual(['Kiosk']);
  });

  test('accountName is the name of the booking account, both for an id and for a new account', () => {
    const db = freshDb();
    const household = createAccount(db, 'Haushalt');
    const files = [statementFile('a.pdf', [account({ iban: GIRO, lines: [line()] })])];
    const existing: AccountChoices = { [GIRO]: { bank: { create: { name: 'Giro', kind: 'giro' } }, account: household.id } };
    const planExisting = planOf(db, files, existing);
    const keys = planExisting.statements[0]!.rows.map((r) => r.key);
    expect(attachRows(db, planExisting, files, keys)[0]!.accountName).toBe('Haushalt');

    const db2 = freshDb();
    const planNew = planOf(db2, files, { [GIRO]: { bank: { create: { name: 'Giro', kind: 'giro' } }, account: 'new:Sparen' } });
    expect(attachRows(db2, planNew, files, keys)[0]!.accountName).toBe('Sparen');
  });

  test('mergedText is true only for Trade Republic or Scalable Capital with a counterparty', () => {
    const cases: [string, string | null, boolean][] = [
      ['Trade Republic', 'Kaufmann', true],
      ['Scalable Capital', 'Kaufmann', true],
      ['Trade Republic', null, false],
      ['Testbank', 'Kaufmann', false],
    ];
    for (const [institution, counterparty, expected] of cases) {
      const db = freshDb();
      const files = [statementFile('a.pdf', [account({ iban: GIRO, institution, lines: [line({ counterparty })] })])];
      const plan = planOf(db, files);
      const keys = plan.statements[0]!.rows.map((r) => r.key);
      expect(attachRows(db, plan, files, keys)[0]!.mergedText).toBe(expected);
    }
  });

  test('date is the booking date and the amounts and texts are taken from the line', () => {
    const db = freshDb();
    const files = [statementFile('a.pdf', [account({ iban: GIRO, lines: [line()] })])];
    const plan = planOf(db, files);
    const keys = plan.statements[0]!.rows.map((r) => r.key);
    const [row] = attachRows(db, plan, files, keys);
    expect(row).toEqual({
      key: keys[0],
      counterparty: 'Bäckerei',
      operation: 'Kartenzahlung',
      purpose: 'Kaffee',
      cents: -350,
      date: '2025-03-05',
      accountName: 'Bank',
      mergedText: false,
    });
  });
});
