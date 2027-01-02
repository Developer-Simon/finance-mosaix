import type { RateChange } from '../balances/bankAccounts';
import type { CategoryKind } from '../db/migrations';
import type { DepositOp } from '../deposits/types';
import type { PortfolioOp } from '../portfolio/types';
import type { StatementLine } from '../statements/types';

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
export interface ImportSourceInput { fileName: string; sheetName: string; month: string; excelNr: number; lastImported: string; split?: boolean }
export interface LinkRef { month: string; excelNr: number; categoryId: number }
// linkRef wird innerhalb von apply in linkedLineId aufgelöst.
export interface LineInput { id?: number; categoryId: number | null; amountCents?: number; expression?: string | null; linkedLineId?: number | null; linkRef?: LinkRef }
export interface TransactionInput {
  date: string; dateIsEstimated?: boolean; accountId: number; text: string; note?: string;
  totalCents?: number | null; lines: LineInput[]; isCorrection?: boolean;
}
export interface BalanceValue { cents: number; expression: string | null }
/** Herkunft eines Standes. */
export type BalanceSource = 'manual' | 'excel' | 'statement';
/** Auszugswert eines Standes. decided: der Auszugswert ist übernommen oder bewusst behalten. */
export interface StatementBalance { cents: number; decided: boolean }
/** Operationen auf Kontostände und Eröffnungen. Sie schreiben über store.ts, nicht über Buchungen. */
export type StateOp =
  | { type: 'setBalance'; bankAccountId: number; month: string; value: BalanceValue | null; source: BalanceSource; excel?: BalanceValue | null; statement?: StatementBalance }
  | { type: 'setSplit'; month: string; amounts: { accountId: number; cents: number }[] }
  | { type: 'setOpeningTotal'; month: string; cents: number; accountId: number }
  | { type: 'setRateChanges'; bankAccountId: number; changes: RateChange[] };
// Buchung im Batch: create = Index unter den create-Operationen des Batches.
export type BookingRef = { create: number } | { id: number } | null;
export type SourceRef = { statement: number; line: number } | { sourceId: number };
// line: Position der Teilzeile in der Buchung; null oder fehlend heißt keine Teilzeile.
export interface StatementLineInput extends StatementLine { fingerprint: string; occurrence: number; skipped: boolean; booking: BookingRef; line?: number | null }
export interface StatementInput { bankAccountId: number; from: string; to: string; openingCents: number; closingCents: number; fileId: number; lines: StatementLineInput[] }
/** Bankkonto, dessen Zins die Buchung ist; 'none' = kein Zins; null = automatisch erkennen. */
export type InterestMark = number | 'none' | null;

export type LedgerOp =
  | { type: 'create'; input: TransactionInput; source?: ImportSourceInput }
  | { type: 'update'; id: number; input: TransactionInput; source?: ImportSourceInput }
  | { type: 'delete'; id: number }
  | { type: 'markInterest'; id: number; mark: InterestMark }
  | { type: 'tombstone'; month: string; excelNr: number; lastImported: string }   // „ignorieren“ ohne Buchung
  | { type: 'importStatements'; statements: StatementInput[]; rebook: { sourceId: number; booking: BookingRef; skipped: boolean; line?: number | null }[]; pairs: [SourceRef, SourceRef][] }
  | StateOp
  | DepositOp
  | PortfolioOp;
export interface BatchResult { created: number[]; updated: number[]; deleted: number[] }
