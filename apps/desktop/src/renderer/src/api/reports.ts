import type { CashFlow, DataMonths, OverviewReport, TrendReport } from '@mosaix/core';
import type { Request } from './ledger';

export interface ReportsApi {
  months(): Promise<DataMonths>;
  overview(month: string): Promise<OverviewReport>;
  trend(q: { from: string; to: string; accountId?: number; categoryId?: number }): Promise<TrendReport>;
  flow(q: { from: string; to: string }): Promise<CashFlow>;
}

/** Baut eine Query in fester Reihenfolge und lässt undefined-Werte weg. */
function query(entries: [string, string | number | undefined][]): string {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.toString();
}

export function createReportsApi(request: Request, bookId: string): ReportsApi {
  const base = `/api/books/${encodeURIComponent(bookId)}/reports`;

  return {
    months: () => request('GET', `${base}/months`),
    overview: (month) => request('GET', `${base}/overview?${query([['month', month]])}`),
    trend: (q) =>
      request(
        'GET',
        `${base}/trend?${query([
          ['from', q.from],
          ['to', q.to],
          ['accountId', q.accountId],
          ['categoryId', q.categoryId],
        ])}`,
      ),
    flow: (q) => request('GET', `${base}/flow?${query([['from', q.from], ['to', q.to]])}`),
  };
}
