import type { BalanceReport, BankAccount, BankAccountInput, MergePreview, RateChange, SplitProposal } from '@mosaix/core';
import type { HistoryState, Request } from './ledger';

export type BankAccountPatch = Partial<BankAccountInput> & { sortOrder?: number; archived?: boolean; rateChanges?: RateChange[] };

export interface BalancesApi {
  report(month: string): Promise<BalanceReport>;
  setBalance(month: string, bankAccountId: number, input: string): Promise<HistoryState>;
  split(month: string): Promise<SplitProposal>;
  applySplit(month: string): Promise<HistoryState>;
  correct(month: string, body: { accountId: number; text: string; categoryId: number | null }): Promise<HistoryState>;
  decideStatement(month: string, bankAccountId: number, take: boolean): Promise<HistoryState>;
  bankAccounts(): Promise<BankAccount[]>;
  orderBankAccounts(ids: number[]): Promise<BankAccount[]>;
  createBankAccount(input: BankAccountInput): Promise<BankAccount>;
  updateBankAccount(id: number, patch: BankAccountPatch): Promise<BankAccount>;
  deleteBankAccount(id: number): Promise<void>;
  mergePreview(sourceId: number, targetId: number): Promise<MergePreview>;
  mergeBankAccount(sourceId: number, targetId: number): Promise<BankAccount>;
}

export function createBalancesApi(request: Request, bookId: string): BalancesApi {
  const base = `/api/books/${encodeURIComponent(bookId)}`;
  const monthPath = (month: string) => `${base}/balances/${encodeURIComponent(month)}`;

  return {
    report: (month) => request('GET', `${base}/balances?${new URLSearchParams({ month }).toString()}`),
    setBalance: (month, bankAccountId, input) =>
      request('PUT', `${monthPath(month)}/${bankAccountId}`, { input }),
    split: (month) => request('GET', `${monthPath(month)}/split`),
    applySplit: (month) => request('PUT', `${monthPath(month)}/split`),
    correct: (month, body) => request('POST', `${monthPath(month)}/correction`, body),
    decideStatement: (month, bankAccountId, take) =>
      request('PUT', `${monthPath(month)}/${bankAccountId}/statement`, { take }),
    bankAccounts: () => request('GET', `${base}/bank-accounts`),
    orderBankAccounts: (ids) => request('PUT', `${base}/bank-accounts/order`, { ids }),
    createBankAccount: (input) => request('POST', `${base}/bank-accounts`, input),
    updateBankAccount: (id, patch) => request('PATCH', `${base}/bank-accounts/${id}`, patch),
    deleteBankAccount: async (id) => {
      await request<unknown>('DELETE', `${base}/bank-accounts/${id}`);
    },
    mergePreview: (sourceId, targetId) =>
      request('GET', `${base}/bank-accounts/${sourceId}/merge/${targetId}`),
    mergeBankAccount: (sourceId, targetId) =>
      request('POST', `${base}/bank-accounts/${sourceId}/merge`, { targetId }),
  };
}
