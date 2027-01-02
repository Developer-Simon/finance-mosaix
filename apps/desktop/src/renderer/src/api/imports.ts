import type {
  AccountProposal,
  AccountTarget,
  BalanceDiffRow,
  BankProposal,
  BankTarget,
  CanonLine,
  CanonRow,
  CategoryTarget,
  ColumnProposal,
  CommitResult,
  DepositDiffRow,
  DepositProposal,
  DepositTarget,
  DepotChoice,
  DiffAction,
  DiffLink,
  LinkAction,
  PortfolioReview,
  PositionProposal,
  PositionReview,
  PositionTarget,
  RowAction,
  DiffRow,
  DiffStatus,
  SheetColumn,
  SheetDiff,
  SheetIssue,
  SheetSelection,
  SkippedSheet,
  SplitPart,
} from '@mosaix/core/import';
import { ApiError, type Connection } from './client';
import type { Request } from './ledger';

export type {
  AccountProposal,
  AccountTarget,
  BalanceDiffRow,
  BankProposal,
  BankTarget,
  CanonLine,
  CanonRow,
  CategoryTarget,
  ColumnProposal,
  CommitResult,
  DepositDiffRow,
  DepositProposal,
  DepositTarget,
  DepotChoice,
  DiffAction,
  DiffLink,
  LinkAction,
  PortfolioReview,
  PositionProposal,
  PositionReview,
  PositionTarget,
  RowAction,
  DiffRow,
  DiffStatus,
  SheetColumn,
  SheetDiff,
  SheetIssue,
  SkippedSheet,
  SplitPart,
};

// Aus den Depot-Zeilen abgeleitet, weil der Core diese Typen nicht über @mosaix/core/import exportiert.
export type PortfolioAction = NonNullable<PositionReview['quantities'][number]['defaultAction']>;
export type QuantityRow = PositionReview['quantities'][number];
export type PriceRow = PositionReview['prices'][number];
export type OpeningMove = NonNullable<PositionReview['openingMove']>;

/** Antwort auf den Upload: Blätter mit Hinweisen, Vorschläge für Spalten und Konten. */
export interface ImportSession {
  importId: string;
  fileName: string;
  sheets: { name: string; month: string | null; hidden: boolean; rows: number; issues: SheetIssue[] }[];
  skipped: SkippedSheet[];
  columns: ColumnProposal[];
  accounts: AccountProposal[];
  bankAccounts: BankProposal[];
  /** Festgelder der Mappe aus den Blättern (Excel-Name, Vorschlag). */
  deposits: DepositProposal[];
  /** Alle vorhandenen Festgelder für die Auswahl. */
  depositOptions: { id: number; name: string }[];
  /** Vorhandene Tagesgeldkonten, denen ein Festgeld-Eintrag zugeordnet werden kann. */
  savingsOptions: { id: number; name: string }[];
  /** Excel-Depot-Positionen mit Vorschlag für das Wertpapier. */
  positions: PositionProposal[];
  /** Vorhandene Wertpapiere für die Auswahl. */
  securityOptions: { id: number; name: string }[];
  /** Vorhandene Depots für die Auswahl. */
  depotOptions: { id: number; name: string; archived?: boolean }[];
}

export interface PreviewBody {
  sheets: SheetSelection[];
  columns: Record<string, CategoryTarget>;
  accounts: Record<string, AccountTarget>;
  bankAccounts: Record<string, BankTarget>;
  deposits: Record<string, DepositTarget>;
  /** Ziele der Excel-Depot-Positionen; fehlen sie, gilt der Vorschlag. */
  positions?: Record<string, PositionTarget>;
}

export interface CommitBody extends PreviewBody {
  decisions: Record<string, RowAction>;
  /** Entscheidungen des Depot-Abgleichs, Zeilenschlüssel → Aktion. */
  portfolioDecisions?: Record<string, PortfolioAction>;
  /** Zuordnung der Summenzeilen: Zeilenschlüssel → Festgeld, dem die Differenz gehört. */
  depositAssignments?: Record<string, number>;
  /** Einordnung geänderter Festgeld-Stände; fehlende Schlüssel nehmen den Vorschlag. */
  depositKinds?: Record<string, 'interest' | 'flow'>;
  /** Teile je Excel-Zeile (DiffRow.key), die als mehrere Buchungen angelegt werden. */
  splits?: Record<string, SplitPart[]>;
}

export interface ImportsApi {
  upload(file: File, onProgress?: (fraction: number) => void): Promise<ImportSession>;
  preview(importId: string, body: PreviewBody): Promise<{ sheets: SheetDiff[] }>;
  portfolio(importId: string, body: CommitBody): Promise<PortfolioReview>;
  commit(importId: string, body: CommitBody): Promise<CommitResult>;
  discard(importId: string): Promise<void>;
}

export function createImportsApi(conn: Connection, request: Request, bookId: string): ImportsApi {
  const base = `/api/books/${encodeURIComponent(bookId)}/imports`;

  return {
    upload: (file, onProgress) =>
      new Promise<ImportSession>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${conn.apiBase}${base}`);
        xhr.setRequestHeader('authorization', `Bearer ${conn.token}`);
        xhr.setRequestHeader('content-type', 'application/octet-stream');
        xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
        };
        xhr.onload = () => {
          let data: unknown;
          try {
            data = xhr.responseText ? (JSON.parse(xhr.responseText) as unknown) : undefined;
          } catch {
            reject(new ApiError(xhr.status, 'internal', xhr.responseText));
            return;
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(data as ImportSession);
            return;
          }
          const err = (data ?? {}) as { error?: string; message?: string };
          reject(new ApiError(xhr.status, err.error ?? 'internal', err.message ?? ''));
        };
        xhr.onerror = () => reject(new ApiError(0, 'internal', 'network error'));
        xhr.send(file);
      }),
    preview: (importId, body) =>
      request<{ sheets: SheetDiff[] }>('POST', `${base}/${encodeURIComponent(importId)}/preview`, body),
    portfolio: (importId, body) =>
      request<PortfolioReview>('POST', `${base}/${encodeURIComponent(importId)}/portfolio`, body),
    commit: (importId, body) =>
      request<CommitResult>('POST', `${base}/${encodeURIComponent(importId)}/commit`, body),
    discard: async (importId) => {
      await request<unknown>('DELETE', `${base}/${encodeURIComponent(importId)}`);
    },
  };
}
