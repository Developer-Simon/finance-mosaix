import type {
  BalanceFix, BalanceTarget, ConversationEntry, DataScope, RowSuggestion, ScopeSample, TokenValue,
} from '@mosaix/core/assistant';
import type { AccountChoices } from '@mosaix/core/statements';
import type { Request } from './ledger';

export type { BalanceFix, BalanceTarget, ConversationEntry, DataScope, RowSuggestion, ScopeSample, TokenValue };

/** Vorschlag mit stale aus der Ansicht; der Server setzt es bei jeder Ansicht neu. */
export type FixEntry = Extract<ConversationEntry, { type: 'fix' }> & { stale?: boolean };

/** Vorschau eines Differenzfalls, spiegelt BalancePreview im Server. */
export interface BalancePreview {
  from: string;
  count: number;
  limit: number;
  tooLarge: boolean;
  starts: { month: string; count: number }[];
  payload: string | null;          // null, wenn zu groß
  outgoingText: string;
}

/** Ein Differenzfall in der Auswahl; accountName null: alle Konten. */
export interface BalanceSubject extends BalanceTarget { accountName: string | null }

export type AssistantModel = 'haiku' | 'sonnet' | 'opus';

/** Spiegel von AssistantStatus im Server. */
export interface AssistantStatus {
  available: boolean;
  enabled: boolean;
  connection: { state: 'disconnected' | 'ready'; name: string | null; stale?: boolean };
  startCommand: string | null;
  desktop: { config: string; prompt: string } | null;
  model: AssistantModel | null;
  cacheExpiresAt: string | null;
  keepCacheWarm: boolean;
}

/** Spiegel der Ansicht des Gesprächs zu einem Buch. */
export interface AssistantView {
  revision: number;
  status: AssistantStatus;
  busy: boolean;
  entries: ConversationEntry[];
  discardable: string[];
  suggestions: ({ key: string } & RowSuggestion)[];
  scope: DataScope;
  consent: { message: boolean; rows: boolean; balances: boolean };     // Freigabe je Stufe
  memory: { id: number; text: string; created: string }[];  // gemerkte Notizen, created: JJJJ-MM-TT
  balance: { obscure: boolean; active: boolean | null; namesSent: boolean };   // Betragsart, festgelegt und Stand der Namen
}

/** Anhang einer Nachricht: die angenommenen Auszüge, ihre Konten und die gewählten Zeilen. */
export interface Attachment { importId: string; accounts: AccountChoices; keys: string[] }

export interface AssistantApi {
  view(after: number | null, signal: AbortSignal): Promise<AssistantView>;
  send(body: { text: string; attachment: Attachment | null; consent: boolean; balance?: BalanceTarget | null }): Promise<AssistantView>;
  cancel(): Promise<AssistantView>;
  discard(messageId: string): Promise<AssistantView>;
  /** Leert den Verlauf; mit disconnect trennt sich außerdem der Agent. */
  clear(disconnect: boolean): Promise<AssistantView>;
  setScope(scope: DataScope): Promise<AssistantView>;
  forget(noteId: number): Promise<AssistantView>;
  sample(body: { attachment: Attachment; scope: DataScope }): Promise<ScopeSample>;
  previewBalance(body: { balance: BalanceTarget; text: string }): Promise<BalancePreview>;
  setObscure(on: boolean): Promise<AssistantView>;
  setEnabled(
    enabled: boolean,
    options?: { model?: AssistantModel | null; keepCacheWarm?: boolean },
  ): Promise<AssistantStatus>;
}

export function createAssistantApi(request: Request, bookId: string): AssistantApi {
  const base = `/api/books/${encodeURIComponent(bookId)}/assistant`;

  return {
    view: (after, signal) =>
      request('GET', after === null ? base : `${base}?after=${after}`, undefined, signal),
    send: (body) => request('POST', `${base}/messages`, body),
    cancel: () => request('POST', `${base}/cancel`),
    discard: (messageId) => request('POST', `${base}/messages/${encodeURIComponent(messageId)}/discard`),
    clear: (disconnect) => request('POST', `${base}/clear`, { disconnect }),
    setScope: (scope) => request('PUT', `${base}/scope`, scope),
    forget: (noteId) => request('DELETE', `${base}/memory/${noteId}`),
    sample: (body) => request('POST', `${base}/sample`, body),
    previewBalance: (body) => request('POST', `${base}/balance-preview`, body),
    setObscure: (on) => request('PUT', `${base}/obscure`, { on }),
    // Der Schalter gilt für die ganze App, nicht je Buch.
    setEnabled: (enabled, options) => request('PUT', '/api/assistant', { enabled, ...options }),
  };
}
