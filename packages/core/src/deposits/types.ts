import type { BalanceValue } from '../ledger/types';

export type InterestMode = 'end' | 'compound' | 'payout';
/** rateMilli in Tausendstel Prozent: 2750 = 2,75 %. */
/** Regelmäßige Einzahlung eines Sparplans, zum Beispiel eines Bausparvertrags. */
export interface SavingPlan { cents: number; everyMonths: 1 | 3 | 12 }
/**
 * Mit `saving` ist es ein Sparplan: Der Anlagebetrag darf 0 sein, die Zinsen kommen zum Jahresende
 * (mode ist dann 'compound'), und months 0 heißt „ohne Ende“.
 */
export interface DepositTerms { principalCents: number; rateMilli: number; start: string; months: number; mode: InterestMode; saving?: SavingPlan }
/** terms null: nur aus Excel bekannt. closedOn: von Hand beendet. */
export interface Deposit { id: number; name: string; terms: DepositTerms | null; closedOn: string | null; sortOrder: number }
export type StandSource = 'manual' | 'excel';
/** Veränderung zum Vormonat: Zinsgutschrift oder Ein-/Auszahlung. */
export type StandKind = 'interest' | 'flow';
/** value null: kein echter Stand, nur der gemerkte Excel-Wert. */
export interface DepositStand { month: string; value: BalanceValue | null; source: StandSource; excel: BalanceValue | null; kind?: StandKind | null }
export type DepositRole = 'open' | 'interest' | 'repayment';
export interface DepositLink { depositId: number; transactionId: number; role: DepositRole; date: string; cents: number }
export interface DepositData { deposit: Deposit; stands: DepositStand[]; links: DepositLink[] }
export interface Credit { date: string; cents: number }
export interface StandAt { cents: number; expression: string | null; kind: 'computed' | StandSource }
export interface InterestEntry { month: string; cents: number; received: boolean }

/** Operationen auf Festgeld. Neue Festgelder bekommen ihre Id vorab von nextDepositId. */
export type DepositOp =
  | { type: 'saveDeposit'; depositId: number; name: string; terms: DepositTerms | null; closedOn: string | null }
  | { type: 'deleteDeposit'; depositId: number }
  | { type: 'setDepositStand'; depositId: number; month: string; value: BalanceValue | null; source: StandSource; excel?: BalanceValue | null; kind?: StandKind | null }
  | { type: 'linkDeposit'; depositId: number; transactionId: number; role: DepositRole }
  | { type: 'unlinkDeposit'; transactionId: number }
  | { type: 'setDepositAlias'; depositId: number; name: string }   // Excel-Name, Teil des Undo-Schritts
  // Verknüpft eine Buchung, die derselbe Batch erst anlegt: create = Index unter den create-Operationen.
  | { type: 'linkNewBooking'; depositId: number; create: number; role: DepositRole }
  // Umwandlung in beide Richtungen; die Stände und Excel-Namen wandern mit.
  | { type: 'depositToSavings'; depositId: number; month: string }
  | { type: 'savingsToDeposit'; depositId: number; bankAccountId: number };
