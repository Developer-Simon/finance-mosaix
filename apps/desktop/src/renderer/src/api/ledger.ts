import type {
  Account,
  BatchResult,
  Category,
  CategoryKind,
  CategoryNode,
  CombineBlock,
  DuplicateChoice,
  DuplicatePreview,
  InterestChoice,
  InterestMark,
  LedgerOp,
  NewAccountInput,
  SeparateState,
  Transaction,
} from '@mosaix/core';
import type { RuleInput, RuleOverview, SuggestionRule } from '@mosaix/core/suggestions';

export interface HistoryState { canUndo: boolean; canRedo: boolean }

/** Gemerkte Kategorie für Umbuchungen zwischen eigenen Konten; null, wenn keine (mehr) vorhanden ist. */
export interface TransferCategory { categoryId: number | null }

export type Request = <T>(method: string, path: string, body?: unknown, signal?: AbortSignal) => Promise<T>;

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
  combineCheck(ids: number[]): Promise<{ combine: CombineBlock | null; separate: SeparateState }>;
  combine(ids: number[]): Promise<BatchResult & HistoryState>;
  separate(id: number): Promise<BatchResult & HistoryState>;
  duplicateCheck(ids: [number, number]): Promise<DuplicatePreview>;
  duplicateCandidates(id: number): Promise<Transaction[]>;
  mergeDuplicate(ids: [number, number], choice: DuplicateChoice): Promise<BatchResult & HistoryState>;
  transferCategory(): Promise<TransferCategory>;
  setTransferCategory(categoryId: number): Promise<TransferCategory>;
  suggestionRules(): Promise<RuleOverview>;
  createSuggestionRule(input: RuleInput): Promise<SuggestionRule>;
  updateSuggestionRule(id: number, input: RuleInput): Promise<SuggestionRule>;
  deleteSuggestionRule(id: number): Promise<void>;
  disableSuggestions(key: string): Promise<{ id: number; key: string }>;
  /** Als wessen Zins sich eine Buchung zuordnen lässt und was gewählt ist. */
  interestChoice(transactionId: number): Promise<InterestChoice>;
  /** Ordnet eine Buchung von Hand zu, markiert sie als „kein Zins“ oder stellt die Automatik her. */
  setInterest(transactionId: number, mark: InterestMark): Promise<HistoryState>;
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
    combineCheck: (ids) => request('POST', `${base}/transactions/combine-check`, { ids }),
    combine: (ids) => request('POST', `${base}/transactions/combine`, { ids }),
    separate: (id) => request('POST', `${base}/transactions/${id}/separate`),
    duplicateCheck: (ids) => request('POST', `${base}/transactions/duplicate-check`, { ids }),
    duplicateCandidates: (id) => request('GET', `${base}/transactions/${id}/duplicate-candidates`),
    mergeDuplicate: (ids, choice) => request('POST', `${base}/transactions/merge-duplicate`, { ids, choice }),
    transferCategory: () => request('GET', `${base}/transfer-category`),
    setTransferCategory: (categoryId) => request('PUT', `${base}/transfer-category`, { categoryId }),
    suggestionRules: () => request('GET', `${base}/suggestion-rules`),
    createSuggestionRule: (input) => request('POST', `${base}/suggestion-rules`, input),
    updateSuggestionRule: (id, input) => request('PUT', `${base}/suggestion-rules/${id}`, input),
    deleteSuggestionRule: async (id) => {
      await request<unknown>('DELETE', `${base}/suggestion-rules/${id}`);
    },
    disableSuggestions: (key) => request('POST', `${base}/suggestion-rules/disabled`, { key }),
    interestChoice: (transactionId) => request('GET', `${base}/transactions/${transactionId}/interest`),
    setInterest: (transactionId, mark) => request('PUT', `${base}/transactions/${transactionId}/interest`, { mark }),
  };
}
