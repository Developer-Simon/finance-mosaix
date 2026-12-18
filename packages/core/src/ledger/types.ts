import type { CategoryKind } from '../db/migrations';

export interface Account { id: number; name: string; archived: boolean }
export interface Category { id: number; parentId: number | null; name: string; kind: CategoryKind; sortOrder: number }
export interface CategoryNode extends Category { children: Category[] }
export interface Line { id: number; position: number; categoryId: number | null; amountCents: number; expression: string | null; linkedLineId: number | null }
export interface Transaction {
  id: number; date: string; dateIsEstimated: boolean; accountId: number; text: string; note: string;
  totalCents: number | null;   // nicht null = aufgeteilt; lines[0] ist der Rest
  lines: Line[];               // nach position sortiert
  excelNr: number | null;      // aus import_sources, sonst null
}
export interface ImportSourceInput { fileName: string; sheetName: string; month: string; excelNr: number; lastImported: string }
export interface LinkRef { month: string; excelNr: number; categoryId: number }
// linkRef wird innerhalb von apply in linkedLineId aufgelöst.
export interface LineInput { id?: number; categoryId: number | null; amountCents?: number; expression?: string | null; linkedLineId?: number | null; linkRef?: LinkRef }
export interface TransactionInput {
  date: string; dateIsEstimated?: boolean; accountId: number; text: string; note?: string;
  totalCents?: number | null; lines: LineInput[];
}
export type LedgerOp =
  | { type: 'create'; input: TransactionInput; source?: ImportSourceInput }
  | { type: 'update'; id: number; input: TransactionInput; source?: ImportSourceInput }
  | { type: 'delete'; id: number }
  | { type: 'tombstone'; month: string; excelNr: number; lastImported: string };   // „ignorieren“ ohne Buchung
export interface BatchResult { created: number[]; updated: number[]; deleted: number[] }
