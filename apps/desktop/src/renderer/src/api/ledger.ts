import type {
  Account,
  BatchResult,
  Category,
  CategoryKind,
  CategoryNode,
  LedgerOp,
  NewAccountInput,
  Transaction,
} from '@mosaix/core';

export interface HistoryState { canUndo: boolean; canRedo: boolean }

/** Gemerkte Kategorie für Umbuchungen zwischen eigenen Konten; null, wenn keine (mehr) vorhanden ist. */
export interface TransferCategory { categoryId: number | null }

export type Request = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export interface LedgerApi {
  accounts(): Promise<Account[]>;
  createAccount(input: NewAccountInput): Promise<Account>;
  updateAccount(id: number, patch: { name?: string; archived?: boolean }): Promise<Account>;
  deleteAccount(id: number): Promise<void>;
  mergeAccount(accountId: number, targetId: number): Promise<void>;
  categories(): Promise<CategoryNode[]>;
  createCategory(input: { name: string; parentId: number | null; kind?: CategoryKind }): Promise<Category>;
  updateCategory(id: number, patch: { name?: string; kind?: CategoryKind; sortOrder?: number }): Promise<Category>;
  mergeCategory(id: number, targetId: number): Promise<void>;
  deleteCategory(id: number): Promise<void>;
  transactions(query: { month?: string; q?: string }): Promise<Transaction[]>;
  batch(ops: LedgerOp[]): Promise<BatchResult & HistoryState>;
  undo(): Promise<BatchResult & HistoryState>;
  redo(): Promise<BatchResult & HistoryState>;
  history(): Promise<HistoryState>;
  transferCategory(): Promise<TransferCategory>;
  setTransferCategory(categoryId: number): Promise<TransferCategory>;
}

export function createLedgerApi(request: Request, bookId: string): LedgerApi {
  const base = `/api/books/${encodeURIComponent(bookId)}`;

  return {
    accounts: () => request('GET', `${base}/accounts`),
    createAccount: (input) => request('POST', `${base}/accounts`, input),
    updateAccount: (id, patch) => request('PATCH', `${base}/accounts/${id}`, patch),
    deleteAccount: async (id) => {
      await request<unknown>('DELETE', `${base}/accounts/${id}`);
    },
    mergeAccount: async (accountId, targetId) => {
      await request<unknown>('POST', `${base}/accounts/${accountId}/merge`, { targetId });
    },
    categories: () => request('GET', `${base}/categories`),
    createCategory: (input) => request('POST', `${base}/categories`, input),
    updateCategory: (id, patch) => request('PATCH', `${base}/categories/${id}`, patch),
    mergeCategory: async (id, targetId) => {
      await request<unknown>('POST', `${base}/categories/${id}/merge`, { targetId });
    },
    deleteCategory: async (id) => {
      await request<unknown>('DELETE', `${base}/categories/${id}`);
    },
    transactions: (query) => {
      const params = new URLSearchParams();
      if (query.month !== undefined) params.set('month', query.month);
      if (query.q !== undefined) params.set('q', query.q);
      const qs = params.toString();
      return request('GET', `${base}/transactions${qs ? `?${qs}` : ''}`);
    },
    batch: (ops) => request('POST', `${base}/transactions/batch`, { ops }),
    undo: () => request('POST', `${base}/undo`),
    redo: () => request('POST', `${base}/redo`),
    history: () => request('GET', `${base}/history`),
    transferCategory: () => request('GET', `${base}/transfer-category`),
    setTransferCategory: (categoryId) => request('PUT', `${base}/transfer-category`, { categoryId }),
  };
}
