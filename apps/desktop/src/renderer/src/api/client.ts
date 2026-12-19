import type { BookInfo } from '@mosaix/core';
import { createImportsApi, type ImportsApi } from './imports';
import { createLedgerApi, type LedgerApi, type Request } from './ledger';
import { createReportsApi, type ReportsApi } from './reports';

export interface Connection {
  apiBase: string;
  token: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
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
}

export function createApi(conn: Connection, fetchFn: typeof fetch = fetch): Api {
  const request: Request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const headers: Record<string, string> = { authorization: `Bearer ${conn.token}` };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetchFn(`${conn.apiBase}${path}`, init);
    const text = await res.text();
    const data = text ? (JSON.parse(text) as unknown) : undefined;
    if (!res.ok) {
      const err = (data ?? {}) as { error?: string; message?: string };
      throw new ApiError(res.status, err.error ?? 'internal', err.message ?? '');
    }
    return data as T;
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
  };
}
