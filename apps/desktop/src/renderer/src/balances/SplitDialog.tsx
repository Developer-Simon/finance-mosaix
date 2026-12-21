import type { BalancesApi } from '../api/balances';

/** Platzhalter bis zum Dialog „Anfangskapital aufteilen“ (Task 10b). Rendert nichts. */
export interface SplitDialogProps {
  api: BalancesApi;
  month: string;
  onClose(): void;
  onChanged(): void;
}

export function SplitDialog(_props: SplitDialogProps) {
  return null;
}
