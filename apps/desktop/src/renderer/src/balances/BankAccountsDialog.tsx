import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';

/** Platzhalter bis zum Dialog „Bankkonten verwalten“ (Task 10b). Rendert nichts. */
export interface BankAccountsDialogProps {
  api: BalancesApi;
  ledger: LedgerApi;
  onClose(): void;
  onChanged(): void;
}

export function BankAccountsDialog(_props: BankAccountsDialogProps) {
  return null;
}
