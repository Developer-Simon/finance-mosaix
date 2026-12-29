import type { BookInfo } from '@mosaix/core';
import { createAssistantApi, type AssistantApi } from './assistant';
import { createBalancesApi, type BalancesApi } from './balances';
import { createDepositsApi, type DepositsApi } from './deposits';
import { createExportsApi, type ExportsApi } from './exports';
import { createImportsApi, type ImportsApi } from './imports';
import { createLedgerApi, type LedgerApi, type Request } from './ledger';
import { createPortfolioApi, type PortfolioApi } from './portfolio';
import { createReportsApi, type ReportsApi } from './reports';
import { createStatementsApi, type StatementsApi } from './statements';

export interface Connection {
  apiBase: string;
  token: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Datum des Fehlers, etwa beim Verkauf ohne Bestand. */
    readonly date?: string,
    /** Bei doppeltem Namen: Konto, Bankkonto, Wertpapier, Depot oder Festgeld. */
    readonly subject?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface Api {
  listBooks(): Promise<BookInfo[]>;
  createBook(name: string, password: string | null): Promise<BookInfo>;
  openBook(id: string, password: string | null): Promise<BookInfo>;
  closeBook(id: string): Promise<void>;
  setPassword(id: string, password: string | null): Promise<void>;
  ledger(bookId: string): LedgerApi;
  imports(bookId: string): ImportsApi;
  reports(bookId: string): ReportsApi;
  exports(bookId: string): ExportsApi;
  balances(bookId: string): BalancesApi;
  deposits(bookId: string): DepositsApi;
  portfolio(bookId: string): PortfolioApi;
  statements(bookId: string): StatementsApi;
  assistant(bookId: string): AssistantApi;
}

export type BinaryRequest = (path: string) => Promise<Uint8Array>;

function apiErrorFrom(status: number, data: unknown): ApiError {
  const err = (data ?? {}) as { error?: string; message?: string; date?: string; subject?: string };
  return new ApiError(status, err.error ?? 'internal', err.message ?? '', err.date, err.subject);
}

export function createApi(conn: Connection, fetchFn: typeof fetch = fetch): Api {
  const request: Request = async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> => {
    const headers: Record<string, string> = { authorization: `Bearer ${conn.token}` };
    const init: RequestInit = { method, headers };
    if (signal) init.signal = signal;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetchFn(`${conn.apiBase}${path}`, init);
    const text = await res.text();
    const data = text ? (JSON.parse(text) as unknown) : undefined;
    if (!res.ok) throw apiErrorFrom(res.status, data);
    return data as T;
  };

  const requestBinary: BinaryRequest = async (path) => {
    const headers = { authorization: `Bearer ${conn.token}` };
    const res = await fetchFn(`${conn.apiBase}${path}`, { method: 'GET', headers });
    if (!res.ok) {
      const text = await res.text();
      throw apiErrorFrom(res.status, text ? (JSON.parse(text) as unknown) : undefined);
    }
    return new Uint8Array(await res.arrayBuffer());
  };

  return {
    listBooks: () => request<BookInfo[]>('GET', '/api/books'),
    createBook: (name, password) => request<BookInfo>('POST', '/api/books', { name, password }),
    openBook: (id, password) =>
      request<BookInfo>('POST', `/api/books/${encodeURIComponent(id)}/open`, { password }),
    closeBook: async (id) => {
      await request<unknown>('POST', `/api/books/${encodeURIComponent(id)}/close`);
    },
    setPassword: async (id, password) => {
      await request<unknown>('PUT', `/api/books/${encodeURIComponent(id)}/password`, { password });
    },
    ledger: (bookId) => createLedgerApi(request, bookId),
    imports: (bookId) => createImportsApi(conn, request, bookId),
    reports: (bookId) => createReportsApi(request, bookId),
    exports: (bookId) => createExportsApi(request, requestBinary, bookId),
    balances: (bookId) => createBalancesApi(request, bookId),
    deposits: (bookId) => createDepositsApi(request, bookId),
    portfolio: (bookId) => createPortfolioApi(request, bookId),
    statements: (bookId) => createStatementsApi(conn, request, bookId, fetchFn),
    assistant: (bookId) => createAssistantApi(request, bookId),
  };
}
