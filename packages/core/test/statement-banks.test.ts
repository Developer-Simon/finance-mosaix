import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { listBankAccounts } from '../src/balances/bankAccounts.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { commitStatements } from '../src/statements/commit.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import { readStatement } from '../src/statements/read.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

// Auszug aus einem Fixture-Ordner, über readStatement gelesen.
async function fixture(bank: string, name: string): Promise<StatementFile> {
  const data = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'statements', bank, name)));
  const result = await readStatement(data);
  if (!result.ok) throw new Error(`Fixture abgelehnt: ${result.rejection.reason}`);
  if (result.kind !== 'statement') throw new Error('Fixture ist keine Kontoauszug');
  return { fileName: name, data, sha256: result.sha256, statement: result.statement };
}

// Je unbekannter IBAN der Vorschlag, mit dem Buchungskonto des Vorschlags oder einem neuen „Bank“.
function choicesFor(db: Db, files: StatementFile[]): AccountChoices {
  const choices: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    choices[p.iban] = { bank: p.bank, account: p.account ?? 'new:Bank' };
  }
  return choices;
}

const count = (db: Db, sql: string): number => (db.prepare(sql).get() as { n: number }).n;
const TR_IBAN = 'DE21123456780000012345';
const GIRO_IBAN = 'DE89370400440532013000';
const OTHER_IBAN = 'DE02120300000000202051';

describe('Banken über alle Anbieter', () => {
  test('all three accounts import together, balances match, a repeat changes nothing', async () => {
    const db = freshDb();
    const files = [
      await fixture('trade-republic', 'kontoauszug-2025-03-ok.pdf'),
      await fixture('scalable', 'broker-2025-03-ok.pdf'),
      await fixture('scalable', 'tagesgeld-2025-03-ok.pdf'),
    ];
    const history = new LedgerHistory(db);
    const first = commitStatements(db, history, () => 'b', { files, accounts: choicesFor(db, files), decisions: {} });
    expect(first.created).toBe(23);
    expect(first.conflicts).toBe(0);
    const stands = (db.prepare("SELECT statement_cents AS c FROM balance_checks WHERE month = '2025-03' ORDER BY c").all() as { c: number }[])
      .map((r) => r.c);
    expect(stands).toEqual([116062236, 160045661, 777373].sort((a, b) => a - b));
    expect(listBankAccounts(db)).toHaveLength(3);

    const second = commitStatements(db, history, () => 'b', { files, accounts: choicesFor(db, files), decisions: {} });
    expect(second.created).toBe(0);
    expect(second.balances).toBe(0);
  });

  test('a comdirect transfer pairs with Trade Republic by IBAN', () => {
    const db = freshDb();
    const ledger = createAccount(db, 'Bank').id;
    const giro = statementFile('giro.pdf', [account({
      iban: GIRO_IBAN,
      lines: [{
        bookingDate: '2025-03-13', valueDate: '2025-03-13', cents: -90000, counterparty: 'Trade Republic',
        counterpartyIban: TR_IBAN, operation: 'Überweisung', purpose: 'Depot', rawText: 'Depot',
      }],
    })]);
    const tr = statementFile('tr.pdf', [account({
      iban: TR_IBAN, kind: 'broker_cash', name: 'Verrechnungskonto', institution: 'Trade Republic',
      lines: [{
        bookingDate: '2025-03-14', valueDate: '2025-03-14', cents: 90000, counterparty: null,
        counterpartyIban: null, operation: 'Einzahlung', purpose: 'Depot', rawText: 'Einzahlung',
      }],
    })]);
    const files = [giro, tr];
    const choices: AccountChoices = {};
    for (const p of proposeStatementAccounts(db, files)) choices[p.iban] = { bank: p.bank, account: ledger };
    const result = commitStatements(db, new LedgerHistory(db), () => 'b', { files, accounts: choices, decisions: {} });
    expect(result.pairs).toBe(1);
    expect(result.created).toBe(2);
  });

  test('without an IBAN amount and date suffice, a foreign IBAN prevents the pair', () => {
    const line = (cents: number, counterpartyIban: string | null) => ({
      bookingDate: '2025-03-13', valueDate: '2025-03-13', cents, counterparty: null, counterpartyIban,
      operation: 'Umbuchung', purpose: 'Depot', rawText: 'Umbuchung',
    });
    const pairsOf = (giroIban: string | null): number => {
      const db2 = freshDb();
      const ledger2 = createAccount(db2, 'Bank').id;
      const files = [
        statementFile('giro.pdf', [account({ iban: GIRO_IBAN, lines: [line(-90000, giroIban)] })]),
        statementFile('tr.pdf', [account({ iban: TR_IBAN, kind: 'broker_cash', name: 'Verrechnungskonto', lines: [line(90000, null)] })]),
      ];
      const choices: AccountChoices = {};
      for (const p of proposeStatementAccounts(db2, files)) choices[p.iban] = { bank: p.bank, account: ledger2 };
      return commitStatements(db2, new LedgerHistory(db2), () => 'b', { files, accounts: choices, decisions: {} }).pairs;
    };
    expect(pairsOf(null)).toBe(1);
    expect(pairsOf(OTHER_IBAN)).toBe(0);
  });
});
