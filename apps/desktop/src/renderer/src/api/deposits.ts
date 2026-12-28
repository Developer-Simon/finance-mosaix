import type {
  BookingShare,
  DepositDetail,
  DepositReport,
  DepositRole,
  DepositTerms,
  RateChange,
  InterestBooking,
  InterestMark,
  LinkCandidate,
  SavingsDetail,
  SplitInput,
  SplitPreview,
  VirtualOpeningInput,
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
  virtualOpening(id: number, input: VirtualOpeningInput): Promise<HistoryState>;
  /** Die Id ist die des neuen Bankkontos. */
  toSavings(id: number, month: string): Promise<HistoryState & { id: number }>;
  /** Die Id ist die des neuen Festgelds. */
  toDeposit(bankAccountId: number): Promise<HistoryState & { id: number }>;
  /** Vorschau einer Aufteilung; schreibt nichts. */
  splitPreview(id: number, input: SplitInput): Promise<SplitPreview>;
  /** Teilt das Festgeld auf; `shares` sind die Buchungsanteile je Buchungs-Id. */
  split(id: number, input: SplitInput & { shares?: Record<string, number[]> }): Promise<HistoryState & { ids: number[] }>;
  /** Verteilt eine Buchung auf mehrere Festgelder. */
  shareBooking(transactionId: number, shares: BookingShare[]): Promise<HistoryState>;
  /** Buchungen, die sich als Zins des Bankkontos zuordnen lassen; Suche im Buchungstext. */
  interestCandidates(bankAccountId: number, q: string): Promise<InterestBooking[]>;
  /** Ordnet eine Buchung als Zins zu (Konto-Id), markiert sie als „kein Zins“ (`'none'`) oder stellt die Automatik her (`null`). */
  setInterest(transactionId: number, mark: InterestMark): Promise<HistoryState>;
  /** Ersetzt die Zinsänderungen des Bankkontos; kein Schritt im Verlauf. */
  setRateChanges(bankAccountId: number, rateChanges: RateChange[]): Promise<unknown>;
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
    virtualOpening: (id, input) => request('POST', `${deposits}/${id}/virtual-opening`, input),
    toSavings: (id, month) => request('POST', `${deposits}/${id}/to-savings`, { month }),
    toDeposit: (bankAccountId) => request('POST', `${base}/savings/${bankAccountId}/to-deposit`),
    splitPreview: (id, input) => request('POST', `${deposits}/${id}/split/preview`, input),
    split: (id, input) => request('POST', `${deposits}/${id}/split`, input),
    shareBooking: (transactionId, shares) => request('PUT', `${deposits}/bookings/${transactionId}/shares`, { shares }),
    interestCandidates: (bankAccountId, q) =>
      request('GET', `${base}/savings/${bankAccountId}/candidates?${new URLSearchParams({ q }).toString()}`),
    setRateChanges: (bankAccountId, rateChanges) => request('PATCH', `${base}/bank-accounts/${bankAccountId}`, { rateChanges }),
    setInterest: (transactionId, mark) => request('PUT', `${base}/transactions/${transactionId}/interest`, { mark }),
  };
}
