import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../src/db/database';
import { migrate } from '../src/db/migrations';
import { seedDefaults } from '../src/ledger/defaults';
import { parseWorkbook, previewImport } from '../src/import';

test('preview works when an account name is spelled with different case', async () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-case-')), 'b.db'), null);
  migrate(db);
  seedDefaults(db);
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SampleDE.xlsx')));
  const workbook = await parseWorkbook(bytes);
  const sheet = workbook.sheets[0]!;
  sheet.rows[0]!.account = 'Tagesgeld';
  sheet.rows[1]!.account = 'tagesgeld';

  expect(() => previewImport(db, {
    workbook, sheets: [{ name: sheet.name, month: '2026-06' }], columns: {}, accounts: {},
  })).not.toThrow();
});
