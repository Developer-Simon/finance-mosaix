import { previewImport, type CommitRequest } from '../src/import/commit.ts';
import type { ParsedSheet } from '../src/import/types.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import { proposeStatementAccounts, type AccountChoices, type StatementFile } from '../src/statements/accounts.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { fingerprintOf } from '../src/statements/store.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';
import type { LedgerHistory } from '../src/ledger/history.ts';

export type Db = ReturnType<typeof freshDb>;

export const GIRO = 'DE89370400440532013000';
export const MONTH = '2025-03';
export const LABEL = 'Ausgaben/Lebensmittel';
export const backup = () => 'backup.db';

export const count = (db: Db, sql: string): number => (db.prepare(sql).get() as { n: number }).n;
export const idOf = (db: Db, text: string): number =>
  (db.prepare('SELECT id FROM transactions WHERE text = ?').get(text) as { id: number }).id;
export const lebensmittel = (db: Db): number =>
  (db.prepare("SELECT id FROM categories WHERE name = 'Lebensmittel' AND parent_id IS NOT NULL").get() as { id: number }).id;
export function line(over: Partial<StatementLine> = {}): StatementLine {
  return {
    bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -350, counterparty: 'Bäckerei',
    counterpartyIban: null, operation: 'Kartenzahlung', purpose: 'Kaffee', rawText: 'KARTENZAHLUNG KAFFEE',
    ...over,
  };
}

// Importiert Auszugszeilen auf das Giro-Konto. Mit `categories` bekommt jede Zeile eine Kategorie (nach Text).
export function commitFile(db: Db, history: LedgerHistory, fileName: string, lines: StatementLine[], categories: Record<string, number | null> = {}, target?: number) {
  const files: StatementFile[] = [statementFile(fileName, [account({ iban: GIRO, lines })])];
  const accounts: AccountChoices = {};
  for (const p of proposeStatementAccounts(db, files)) {
    if (p.settled) continue;
    accounts[p.iban] = { bank: p.bank, account: target ?? p.account ?? 'new:Giro' };
  }
  const decisions: Record<string, RowDecision> = {};
  for (const l of lines) {
    const categoryId = categories[l.counterparty ?? ''];
    if (categoryId !== undefined) decisions[`${GIRO}|${fingerprintOf(l)}|1`] = { categoryId };
  }
  return commitStatements(db, history, backup, { files, accounts, decisions });
}

export interface ExcelLine { nr: number; text: string; cents: number }

// Excel-Blatt mit einer Spalte „Lebensmittel“ und einem Konto „Giro“.
export function sheetOf(lines: ExcelLine[]): ParsedSheet {
  return {
    name: 'März 2025', month: MONTH, hidden: false,
    columns: [{ col: 1, letter: 'B', main: 'Ausgaben', sub: 'Lebensmittel', label: LABEL }],
    rows: lines.map((l, i) => ({
      sheetRow: i + 2, excelNr: l.nr, text: l.text, account: 'Giro', totalCents: null, remainderCol: null,
      cells: [{ col: 1, cents: l.cents, kind: 'value', expression: null, linkTo: null, warning: null }],
    })),
    opening: null, issues: [], balances: null, deposits: null, portfolio: null,
  };
}

export function requestOf(db: Db, sheet: ParsedSheet, accountId: number): CommitRequest {
  return {
    fileName: 'Excel.xlsx', data: new Uint8Array([1]),
    workbook: { sheets: [sheet], skipped: [], sha256: 'excel' },
    sheets: [{ name: sheet.name, month: MONTH }],
    columns: { [LABEL]: { categoryId: lebensmittel(db) } },
    accounts: { Giro: { accountId } },
    decisions: {},
  };
}

// Vorschau ohne Entscheidungen, wie sie die Oberfläche zeigt.
export const previewOf = (db: Db, req: CommitRequest) => {
  const { decisions: _decisions, data: _data, fileName: _fileName, ...selection } = req;
  return previewImport(db, selection)[0]!;
};
