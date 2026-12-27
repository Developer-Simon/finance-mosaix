import type {
  DepositDetail,
  DepositReport,
  DepositRole,
  DepositTerms,
  LinkCandidate,
  SavingsDetail,
} from '@mosaix/core';
import type { HistoryState, Request } from './ledger';

export interface DepositsApi {
  report(month: string): Promise<DepositReport>;
  due(): Promise<{ count: number }>;
  detail(id: number, month: string): Promise<DepositDetail>;
  savings(bankAccountId: number, month: string): Promise<SavingsDetail>;
  candidates(q: string): Promise<LinkCandidate[]>;
  create(input: { name: string; terms: DepositTerms }): Promise<HistoryState & { id: number }>;
  update(id: number, input: { name: string; terms: DepositTerms | null; closedOn: string | null }): Promise<HistoryState>;
  remove(id: number): Promise<HistoryState>;
  setStand(id: number, month: string, input: string): Promise<HistoryState>;
  link(id: number, transactionId: number, role: DepositRole): Promise<HistoryState>;
  unlink(id: number, transactionId: number): Promise<HistoryState>;
}

export function createDepositsApi(request: Request, bookId: string): DepositsApi {
  const base = `/api/books/${encodeURIComponent(bookId)}`;
  const deposits = `${base}/deposits`;

  return {
    report: (month) => request('GET', `${deposits}?${new URLSearchParams({ month }).toString()}`),
    due: () => request('GET', `${deposits}/due`),
    detail: (id, month) => request('GET', `${deposits}/${id}?${new URLSearchParams({ month }).toString()}`),
    savings: (bankAccountId, month) =>
      request('GET', `${base}/savings/${bankAccountId}?${new URLSearchParams({ month }).toString()}`),
    candidates: (q) => request('GET', `${deposits}/candidates?${new URLSearchParams({ q }).toString()}`),
    create: (input) => request('POST', deposits, input),
    update: (id, input) => request('PUT', `${deposits}/${id}`, input),
    remove: (id) => request('DELETE', `${deposits}/${id}`),
    setStand: (id, month, input) => request('PUT', `${deposits}/${id}/stands/${encodeURIComponent(month)}`, { input }),
    link: (id, transactionId, role) => request('PUT', `${deposits}/${id}/links/${transactionId}`, { role }),
    unlink: (id, transactionId) => request('DELETE', `${deposits}/${id}/links/${transactionId}`),
  };
}
