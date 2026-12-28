import type { DepositMonthRow } from '../deposits/monthRow';
import type { PortfolioTable } from '../portfolio/monthTable';
import type { BalanceValue } from '../ledger/types';

export type ExportLanguage = 'de' | 'en';
export interface ExportOptions { year: number; withBookings: boolean; language: ExportLanguage }
export interface ExportColumn { categoryId: number | null; main: string; sub: string }   // null = „Ohne Kategorie“; main '' = ohne Gruppe
export type ExportCell =
  | { kind: 'value'; col: number; cents: number }
  | { kind: 'expression'; col: number; cents: number; formula: string }          // Excel-Notation ohne '='
  | { kind: 'remainder'; col: number; cents: number; totalCents: number }        // Formel entsteht im Writer
  | { kind: 'link'; col: number; cents: number; target: { rowIndex: number; col: number } };
// col = Index in YearModel.columns; rowIndex = Index in ExportMonth.rows
export interface ExportRow { nr: number; text: string; account: string; cells: ExportCell[] }
export interface ExportMonth {
  month: string; sheetName: string; rows: ExportRow[]; rowCount: number;
  startCents: number; storedStartCents: number | null; openingAccount: string | null;
  jumpCents: number; accountJumps: number[];              // Sprung = Excel-Summe minus Fortrechnung; Index wie YearModel.accounts; Januar 0
  changeCents: number; accountChanges: number[];          // Index wie YearModel.accounts
  balances: { name: string; value: BalanceValue | null }[];  // Kontostandkontrolle: erwartete Bankkonten des Monats, null = ohne Stand
  deposits: DepositMonthRow[];                              // Festgelder des Monats, leer ohne Buchungen
  portfolio: PortfolioTable | null;                         // Depotblock des Monats, null ohne Buchungen oder nach dem letzten Monat im Buch
}
export type ExportWarningCode = 'uncategorized' | 'extra_column' | 'lines_merged' | 'link_flattened' | 'no_opening_balance';
export interface ExportWarning { code: ExportWarningCode; month: string | null; count: number }
export interface YearModel { year: number; language: ExportLanguage; columns: ExportColumn[]; accounts: string[]; accountStarts: number[]; months: ExportMonth[]; warnings: ExportWarning[] }
export interface ExportSummary { fileName: string; year: number; withBookings: boolean; sheets: { name: string; month: string; bookings: number }[]; bookings: number; warnings: ExportWarning[] }
export interface PreviewCell { text: string; formula?: boolean; bold?: boolean; span?: number; align?: 'left' | 'center' | 'right' }
export interface PreviewRow { label: string; cells: PreviewCell[] }          // label = Excel-Zeilennummer oder '…'
export interface PreviewSheet { name: string; month: string | null; bookings: number; columns: string[]; rows: PreviewRow[] }  // columns = 'A','B',… (+ '…')
export interface ExportPreview { fileName: string; sheets: PreviewSheet[] }
