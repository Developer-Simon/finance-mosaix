import { BookTooNewError } from '../errors';
import type { Db } from './database';
import { seedDefaults } from '../ledger/defaults';
import { INIT_SQL } from './schema/001-init';
import { SPLIT_TOTAL_SQL } from './schema/002-split-total';
import { IMPORT_SQL } from './schema/003-import';
import { BALANCES_SQL } from './schema/004-balances';
import { STATEMENTS_SQL } from './schema/005-statements';
import { ACCOUNT_ALIASES_SQL } from './schema/006-account-aliases';
import { SUGGESTION_RULES_SQL } from './schema/007-suggestion-rules';
import { COMBINED_SOURCES_SQL } from './schema/008-combined-sources';
import { DEPOSITS_SQL } from './schema/009-deposits';
import { DEPOSIT_STAND_KIND_SQL } from './schema/010-deposit-stand-kind';
import { DEPOSIT_SAVING_SQL } from './schema/011-deposit-saving';
import { DEPOSIT_SPLIT_SQL } from './schema/012-deposit-split';
import { INTEREST_SQL } from './schema/013-interest';
import { DEPOSIT_CONTRACT_REF_SQL } from './schema/014-deposit-contract-ref';
import { PORTFOLIO_SQL } from './schema/015-portfolio';
import { EXCEL_MARKS_SQL } from './schema/016-excel-marks';
import { DOCUMENTS_SQL } from './schema/017-documents';
import { DEPOT_ARCHIVE_SQL } from './schema/018-depot-archive';
import { IMPORT_SPLIT_SQL } from './schema/019-import-split';

export interface Migration { version: number; sql: string }

export type CategoryKind = 'income' | 'expense' | 'saving' | 'transfer';

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, sql: INIT_SQL },
  { version: 2, sql: SPLIT_TOTAL_SQL },
  { version: 3, sql: IMPORT_SQL },
  { version: 4, sql: BALANCES_SQL },
  { version: 5, sql: STATEMENTS_SQL },
  { version: 6, sql: ACCOUNT_ALIASES_SQL },
  { version: 7, sql: SUGGESTION_RULES_SQL },
  { version: 8, sql: COMBINED_SOURCES_SQL },
  { version: 9, sql: DEPOSITS_SQL },
  { version: 10, sql: DEPOSIT_STAND_KIND_SQL },
  { version: 11, sql: DEPOSIT_SAVING_SQL },
  { version: 12, sql: DEPOSIT_SPLIT_SQL },
  { version: 13, sql: INTEREST_SQL },
  { version: 14, sql: DEPOSIT_CONTRACT_REF_SQL },
  { version: 15, sql: PORTFOLIO_SQL },
  { version: 16, sql: EXCEL_MARKS_SQL },
  { version: 17, sql: DOCUMENTS_SQL },
  { version: 18, sql: DEPOT_ARCHIVE_SQL },
  { version: 19, sql: IMPORT_SPLIT_SQL },
];

export const LATEST_SCHEMA_VERSION = Math.max(...MIGRATIONS.map((m) => m.version));

export function getSchemaVersion(db: Db): number {
  const hasMeta = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
    .get();
  if (!hasMeta) return 0;
  const row = db
    .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
    .get() as { value: string } | undefined;
  return row ? Number(row.value) : 0;
}

export function needsMigration(db: Db): boolean {
  return getSchemaVersion(db) < LATEST_SCHEMA_VERSION;
}

export function migrate(db: Db): { from: number; to: number } {
  const from = getSchemaVersion(db);
  if (from > LATEST_SCHEMA_VERSION) throw new BookTooNewError();
  for (const migration of MIGRATIONS) {
    if (migration.version <= from) continue;
    db.transaction(() => {
      db.exec(migration.sql);
      // Bücher aus Version 1 haben noch keine Standardkonten und -kategorien.
      if (migration.version === 2) seedDefaults(db);
      db.prepare(
        "INSERT INTO meta (key, value) VALUES ('schema_version', ?) " +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(String(migration.version));
    })();
  }
  return { from, to: getSchemaVersion(db) };
}
