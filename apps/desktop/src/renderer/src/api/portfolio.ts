import type {
  Depot,
  PortfolioReport,
  Security,
  SecurityDetail,
  TradeEntry,
  TradeFields,
  TradeLinkCandidate,
} from '@mosaix/core';
import type { HistoryState, Request } from './ledger';

export interface PortfolioApi {
  /** Bericht bis zum laufenden Monat; `today` ist das heutige Datum des Servers. */
  report(month: string): Promise<PortfolioReport & { today: string }>;
  missing(): Promise<{ count: number }>;
  options(): Promise<{ securities: Security[]; depots: (Depot & { used: boolean })[] }>;
  detail(id: number, month: string): Promise<SecurityDetail>;
  updateSecurity(id: number, input: { name: string; isin: string | null; symbol: string | null }): Promise<HistoryState>;
  removeSecurity(id: number): Promise<HistoryState>;
  /** Führt das Wertpapier `id` in `intoId` zusammen. */
  merge(id: number, intoId: number): Promise<HistoryState>;
  fillInvest(id: number, amounts: { tradeId: number; amountCents: number }[]): Promise<HistoryState>;
  /** Ein leerer Betrag nimmt den Kurs weg. */
  setPrice(id: number, month: string, input: string): Promise<HistoryState>;
  createTrade(entry: TradeEntry): Promise<HistoryState & { id: number; securityId: number }>;
  updateTrade(id: number, fields: TradeFields): Promise<HistoryState>;
  removeTrade(id: number): Promise<HistoryState>;
  /** Ohne Suchtext: Vorschläge zum Vorgang; mit Suchtext: Suche nach Text, Notiz oder Betrag. */
  /** `linked` nimmt auch schon verknüpfte Buchungen in die Suche auf. */
  candidates(tradeId: number, q?: string, linked?: boolean): Promise<TradeLinkCandidate[]>;
  /** `null` löst die Verknüpfung. `align` übernimmt Betrag und Datum der Buchung in den Vorgang. */
  link(tradeId: number, transactionId: number | null, align?: boolean): Promise<HistoryState>;
  renameDepot(id: number, name: string): Promise<HistoryState>;
  createDepot(input: { name: string; bankAccountId: number | null }): Promise<HistoryState>;
  updateDepot(id: number, patch: { name?: string; bankAccountId?: number | null; archived?: boolean }): Promise<HistoryState>;
  removeDepot(id: number): Promise<HistoryState>;
}

export function createPortfolioApi(request: Request, bookId: string): PortfolioApi {
  const base = `/api/books/${encodeURIComponent(bookId)}`;
  const portfolio = `${base}/portfolio`;
  const security = (id: number) => `${portfolio}/securities/${id}`;
  const trade = (id: number) => `${portfolio}/trades/${id}`;
  const depot = (id: number) => `${portfolio}/depots/${id}`;

  return {
    report: (month) => request('GET', `${portfolio}?${new URLSearchParams({ month }).toString()}`),
    missing: () => request('GET', `${portfolio}/missing`),
    options: () => request('GET', `${portfolio}/options`),
    detail: (id, month) => request('GET', `${security(id)}?${new URLSearchParams({ month }).toString()}`),
    updateSecurity: (id, input) => request('PUT', security(id), input),
    removeSecurity: (id) => request('DELETE', security(id)),
    merge: (id, intoId) => request('POST', `${security(id)}/merge`, { intoId }),
    fillInvest: (id, amounts) => request('PUT', `${security(id)}/invest`, { amounts }),
    setPrice: (id, month, input) => request('PUT', `${security(id)}/prices/${encodeURIComponent(month)}`, { input }),
    createTrade: (entry) => request('POST', `${portfolio}/trades`, entry),
    updateTrade: (id, fields) => request('PUT', trade(id), fields),
    removeTrade: (id) => request('DELETE', trade(id)),
    candidates: (tradeId, q, linked) => {
      const query = q === undefined ? '' : `?${new URLSearchParams({ q, ...(linked ? { linked: '1' } : {}) }).toString()}`;
      return request('GET', `${trade(tradeId)}/candidates${query}`);
    },
    link: (tradeId, transactionId, align) => request('PUT', `${trade(tradeId)}/link`, { transactionId, ...(align ? { align } : {}) }),
    renameDepot: (id, name) => request('PUT', depot(id), { name }),
    createDepot: (input) => request('POST', `${portfolio}/depots`, input),
    updateDepot: (id, patch) => request('PUT', depot(id), patch),
    removeDepot: (id) => request('DELETE', depot(id)),
  };
}
