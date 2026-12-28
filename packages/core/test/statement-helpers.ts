import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readStatement } from '../src/statements/read.ts';
import { openDatabase, type Db } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import type { StatementFile } from '../src/statements/accounts.ts';
import type { ParsedStatement, StatementAccount } from '../src/statements/types.ts';

// Datenbank mit Schema; das von migrate angelegte Standardkonto wird entfernt.
export const freshDb = (): Db => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-stmt-')), 'b.db'), null);
  migrate(db);
  db.prepare('DELETE FROM accounts').run();
  return db;
};

// Auszugskonto mit Standardwerten für Giro im März 2025.
export function account(over: Partial<StatementAccount> & { iban: string }): StatementAccount {
  return {
    institution: 'Testbank',
    kind: 'giro',
    name: 'Girokonto',
    from: '2025-03-01',
    to: '2025-03-31',
    openingCents: 0,
    closingCents: 0,
    lines: [],
    ...over,
  };
}

// Auszugsdatei ohne PDF-Inhalt; für Zuordnungstests genügt das geparste Ergebnis.
export function statementFile(fileName: string, accounts: StatementAccount[]): StatementFile {
  const statement: ParsedStatement = { parser: 'test', accounts, omitted: [] };
  return { fileName, data: new Uint8Array(), sha256: fileName, statement };
}

// Echte Testauszüge aus den comdirect-Fixtures, über readStatement gelesen.
export async function fixtureFile(name: string): Promise<StatementFile> {
  const data = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'statements', 'comdirect', name)));
  const result = await readStatement(data);
  if (!result.ok) throw new Error(`Fixture abgelehnt: ${result.rejection.reason}`);
  if (result.kind !== 'statement') throw new Error('Fixture ist keine Kontoauszug');
  return { fileName: name, data, sha256: result.sha256, statement: result.statement };
}
