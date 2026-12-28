import type {
  AccountChoices,
  BookingCandidate,
  ConfirmationCheck,
  ConfirmationDecisions,
  ConfirmationPlan,
  RejectionReason,
  RowDecision,
  StatementAccountProposal,
  StatementCommitResult,
  StatementGroup,
  StatementPlan,
} from '@mosaix/core/statements';
import type { CombineBlock } from '@mosaix/core';
import { ApiError, type Connection } from './client';
import type { Request } from './ledger';

export type { AccountChoices, RowDecision, StatementAccountProposal, StatementCommitResult, StatementGroup, StatementPlan };

/** Ablehnung einer Datei: nur Grund, Seite und Zeile, nie Inhalte. */
export interface StatementRejection {
  reason: RejectionReason;
  page: number | null;
  line: number | null;
}

/** Entwurf eines Auszugs mit Summenfehler: gelesene Salden und Umsatzsumme je Konto, vor der Annahme. */
export interface StatementDraft {
  sha256: string;
  accounts: {
    iban: string;
    name: string;
    from: string;
    to: string;
    lines: number;
    openingCents: number;
    closingCents: number;
    sumCents: number;
  }[];
}

/** Korrigierte Salden je IBAN, in ganzen Cent. */
export type DraftBalances = Record<string, { openingCents: number; closingCents: number }>;

/** Antwort auf den Upload einer Datei: angenommen mit Konten, oder abgelehnt mit Grund. */
export interface UploadedStatement {
  fileName: string;
  accepted: boolean;
  accounts: { iban: string; name: string; from: string; to: string; lines: number }[];
  rejection: StatementRejection | null;
  /** Nur bei abgelehnter Datei mit Summenfehler; sonst null. */
  draft: StatementDraft | null;
  /** Nur bei einer Einlagebestätigung: Schlüssel (sha256 der Datei) und Eckdaten; sonst null. */
  confirmation: { key: string; bank: string; principalCents: number; maturity: string } | null;
}

export interface StatementsApi {
  start(): Promise<{ importId: string }>;
  addFile(importId: string, file: File): Promise<UploadedStatement>;
  removeFile(importId: string, index: number): Promise<void>;
  accounts(importId: string): Promise<StatementAccountProposal[]>;
  preview(importId: string, accounts: AccountChoices): Promise<StatementPlan>;
  group(importId: string, body: { accounts: AccountChoices; decisions: Record<string, RowDecision>; keys: string[] }):
    Promise<{ block: CombineBlock | null; candidates: BookingCandidate[] }>;
  commit(importId: string, body: {
    accounts: AccountChoices;
    decisions: Record<string, RowDecision>;
    groups?: StatementGroup[];
    confirmations?: ConfirmationDecisions;
  }): Promise<StatementCommitResult>;
  discard(importId: string): Promise<void>;
  acceptDraft(importId: string, sha256: string, balances: DraftBalances): Promise<UploadedStatement>;
  confirmations(importId: string): Promise<ConfirmationPlan>;
  checkConfirmations(importId: string, decisions: ConfirmationDecisions): Promise<ConfirmationCheck>;
  removeConfirmation(importId: string, key: string): Promise<void>;
}

export function createStatementsApi(
  conn: Connection,
  request: Request,
  bookId: string,
  fetchFn: typeof fetch = fetch,
): StatementsApi {
  const base = `/api/books/${encodeURIComponent(bookId)}/statement-imports`;

  return {
    start: () => request<{ importId: string }>('POST', base),
    addFile: async (importId, file) => {
      // Die PDF-Datei geht als Rohdaten, der Dateiname im Header (URI-kodiert, wie beim Excel-Upload).
      const res = await fetchFn(`${conn.apiBase}${base}/${encodeURIComponent(importId)}/files`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${conn.token}`,
          'content-type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const text = await res.text();
      const data = text ? (JSON.parse(text) as unknown) : undefined;
      if (!res.ok) {
        const err = (data ?? {}) as { error?: string; message?: string };
        throw new ApiError(res.status, err.error ?? 'internal', err.message ?? '');
      }
      return data as UploadedStatement;
    },
    removeFile: async (importId, index) => {
      await request<unknown>('DELETE', `${base}/${encodeURIComponent(importId)}/files/${index}`);
    },
    accounts: (importId) =>
      request<StatementAccountProposal[]>('GET', `${base}/${encodeURIComponent(importId)}/accounts`),
    preview: (importId, accounts) =>
      request<StatementPlan>('POST', `${base}/${encodeURIComponent(importId)}/preview`, { accounts }),
    group: (importId, body) =>
      request<{ block: CombineBlock | null; candidates: BookingCandidate[] }>('POST', `${base}/${encodeURIComponent(importId)}/group`, body),
    commit: (importId, body) =>
      request<StatementCommitResult>('POST', `${base}/${encodeURIComponent(importId)}/commit`, body),
    discard: async (importId) => {
      await request<unknown>('DELETE', `${base}/${encodeURIComponent(importId)}`);
    },
    acceptDraft: (importId, sha256, balances) =>
      request<UploadedStatement>(
        'POST',
        `${base}/${encodeURIComponent(importId)}/drafts/${encodeURIComponent(sha256)}/accept`,
        { balances },
      ),
    confirmations: (importId) =>
      request<ConfirmationPlan>('GET', `${base}/${encodeURIComponent(importId)}/confirmations`),
    checkConfirmations: (importId, decisions) =>
      request<ConfirmationCheck>('POST', `${base}/${encodeURIComponent(importId)}/confirmations/check`, { decisions }),
    removeConfirmation: async (importId, key) => {
      await request<unknown>('DELETE', `${base}/${encodeURIComponent(importId)}/confirmations/${encodeURIComponent(key)}`);
    },
  };
}
