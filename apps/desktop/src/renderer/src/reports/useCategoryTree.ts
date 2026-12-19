import type { CategoryNode } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import { useReport } from './useReport';

const NONE: CategoryNode[] = [];

/** Kategoriebaum einmal beim Mount laden; bis dahin und bei Fehlern `[]`. */
export function useCategoryTree(ledger: LedgerApi): CategoryNode[] {
  const { data } = useReport(() => ledger.categories(), [ledger]);
  return data ?? NONE;
}
