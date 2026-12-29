import type { DepositReport } from '@mosaix/core';
import type { DepositsApi } from '../api/deposits';
import type { LedgerApi } from '../api/ledger';
import { useMonthReport, type MonthReportState } from '../ui/useMonthReport';

export type DepositsState = MonthReportState<DepositReport>;

/** Lädt den Festgeld-Bericht; die Monatslogik liegt in `useMonthReport`. */
export function useDeposits(api: DepositsApi, ledger: LedgerApi, month: string) {
  return useMonthReport((target) => api.report(target), ledger, month);
}
