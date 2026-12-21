import type { BalanceGroup } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';

/** Platzhalter bis zum Dialog „Abgleichen“ (Task 10b). Rendert nichts. */
export interface CorrectionDialogProps {
  api: BalancesApi;
  ledger: LedgerApi;
  month: string;
  group: BalanceGroup;
  /** null, wenn keine Vorgabe-Kategorie gesetzt ist. */
  correctionCategoryId: number | null;
  onClose(): void;
  onChanged(): void;
}

export function CorrectionDialog(_props: CorrectionDialogProps) {
  return null;
}
