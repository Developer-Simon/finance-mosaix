import type { FastifyPluginAsync } from 'fastify';
import {
  AssistantUnavailableError, BalanceCaseTooLargeError, BookNotFoundError, BookNotOpenError, NotFoundError, type BookRegistry,
} from '@mosaix/core';
import {
  attachRows, balanceCasePayload, CASE_LIMIT, caseStarts, fixIsStale, grantConsent, hasConsent, loadBalanceCase,
  readMemory, readObscure, readScope, removeMemory, scopeSample, writeObscure, writeScope,
  type AttachedRow, type BalanceCase, type BalanceTarget, type Conversation, type ConversationEntry, type DataScope, type MemoryNote, type RowSuggestion, type ScopeSample,
} from '@mosaix/core/assistant';
import { planStatements, type AccountChoices } from '@mosaix/core/statements';
import type { AssistantHub, AssistantStatus } from '../assistant/hub';
import type { BookSessions } from '../sessions';
import { balanceTargetSchema, dataScope, errorResponses as errors } from '../schemas';
import { accountChoices } from './statements';

export interface AssistantChatRoutesOptions {
  registry: BookRegistry;
  assistant: AssistantHub;
  sessions: BookSessions;
  waitMs?: number;
}

export interface AssistantView {
  revision: number;
  status: AssistantStatus;
  busy: boolean;
  entries: ViewEntry[];
  discardable: string[];                                // Nachrichten-Ids mit canDiscard
  suggestions: ({ key: string } & RowSuggestion)[];
  scope: DataScope;
  consent: { message: boolean; rows: boolean; balances: boolean };   // hasConsent(db, 'mcp', level)
  memory: MemoryNote[];                                 // gemerkte Notizen des Buches
  balance: { obscure: boolean; active: boolean | null; namesSent: boolean };   // Betragsart, festgelegt und Stand der Namen
}

type FixEntry = Extract<ConversationEntry, { type: 'fix' }>;
/** Eintrag der Ansicht; Vorschläge tragen stale, bei jeder Ansicht neu berechnet. */
export type ViewEntry = Exclude<ConversationEntry, FixEntry> | (FixEntry & { stale: boolean });

/** Vorschau eines Differenzfalls: was die nächste Nachricht an den Assistenten trüge. Schreibt nichts. */
export interface BalancePreview {
  from: string;
  count: number;
  limit: number;
  tooLarge: boolean;
  starts: { month: string; count: number }[];
  payload: string | null;          // null, wenn zu groß
  outgoingText: string;
}

/** Anhang einer Nachricht: die angenommenen Auszüge, ihre Konten und die gewählten Zeilen. */
export interface Attachment { importId: string; accounts: AccountChoices; keys: string[] }

const WAIT_MS = 25_000;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const messageParams = {
  type: 'object',
  required: ['id', 'messageId'],
  properties: { id: { type: 'string' }, messageId: { type: 'string' } },
} as const;

const viewQuery = {
  type: 'object',
  additionalProperties: false,
  properties: { after: { type: 'integer' } },
} as const;

const attachmentSchema = {
  type: 'object',
  required: ['importId', 'accounts', 'keys'],
  additionalProperties: false,
  properties: {
    importId: { type: 'string' },
    accounts: accountChoices,
    keys: { type: 'array', items: { type: 'string' } },
  },
} as const;

const messageBody = {
  type: 'object',
  required: ['text', 'attachment', 'consent'],
  additionalProperties: false,
  properties: {
    // Mindestens ein Zeichen, das kein Leerzeichen ist.
    text: { type: 'string', minLength: 1, maxLength: 4000, pattern: '\\S' },
    attachment: { anyOf: [attachmentSchema, { type: 'null' }] },
    consent: { type: 'boolean' },
    // Differenzfall statt Anhang; ohne Angabe wie null.
    balance: { anyOf: [balanceTargetSchema, { type: 'null' }] },
  },
} as const;

const balancePreviewBody = {
  type: 'object',
  required: ['balance', 'text'],
  additionalProperties: false,
  properties: {
    balance: balanceTargetSchema,
    // Leer ist erlaubt: die Vorschau steht schon, bevor etwas getippt ist.
    text: { type: 'string', maxLength: 4000 },
  },
} as const;

const obscureBody = {
  type: 'object',
  required: ['on'],
  additionalProperties: false,
  properties: { on: { type: 'boolean' } },
} as const;

const clearBody = {
  type: 'object',
  required: ['disconnect'],
  additionalProperties: false,
  properties: { disconnect: { type: 'boolean' } },
} as const;

const sampleBody = {
  type: 'object',
  required: ['attachment', 'scope'],
  additionalProperties: false,
  properties: { attachment: attachmentSchema, scope: dataScope },
} as const;

export const assistantChatRoutes: FastifyPluginAsync<AssistantChatRoutesOptions> = async (app, opts) => {
  const { registry, assistant, sessions, waitMs = WAIT_MS } = opts;

  // Ein unbekanntes Buch ist 404, ein geschlossenes 409 (aus registry.get).
  const openBook = (id: string) => {
    if (!registry.list().some((book) => book.id === id)) throw new BookNotFoundError();
    return registry.get(id);
  };

  // Das Gespräch des Buches; wechselt das aktive Buch wie die Abfrage.
  const conversationOf = (id: string): Conversation => {
    openBook(id);
    return assistant.conversation(id);
  };

  // Zeilen des Anhangs, in der Reihenfolge des Plans. Unbekannte Schlüssel werfen 404 ohne Schlüssel.
  const rowsOf = (id: string, attachment: Attachment): AttachedRow[] => {
    const { db } = registry.get(id);
    const session = sessions.statements.get(id, attachment.importId);
    const plan = planStatements(db, session.files, attachment.accounts);
    return attachRows(db, plan, session.files, attachment.keys);
  };

  const viewOf = (id: string, conversation: Conversation): AssistantView => {
    const { db } = registry.get(id);
    const entries: ViewEntry[] = conversation.entries.map((e) => (e.type === 'fix' ? { ...e, stale: fixIsStale(db, e.fix) } : e));
    return {
      revision: assistant.revision,
      status: assistant.status(),
      busy: conversation.busy,
      entries,
      discardable: entries.flatMap((e) => (e.type === 'user' && conversation.canDiscard(e.id) ? [e.id] : [])),
      suggestions: [...conversation.suggestions()].map(([key, suggestion]) => ({ key, ...suggestion })),
      scope: readScope(db),
      consent: {
        message: hasConsent(db, 'mcp', 'message'), rows: hasConsent(db, 'mcp', 'rows'), balances: hasConsent(db, 'mcp', 'balances'),
      },
      memory: readMemory(db),
      balance: { obscure: readObscure(db), active: conversation.names.obscured, namesSent: conversation.namesSent },
    };
  };

  app.get<{ Params: { id: string }; Querystring: { after?: number } }>(
    '/api/books/:id/assistant',
    {
      schema: {
        params: bookParams,
        querystring: viewQuery,
        operationId: 'getAssistantView',
        summary: 'Liefert das Gespräch des Assistenten zu einem Buch; mit after wartet die Antwort auf eine Änderung.',
        tags: ['assistant'],
        response: {
          200: { description: 'Die Ansicht des Gesprächs', $ref: 'AssistantView#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id } = request.params;
      const conversation = conversationOf(id);

      const { after } = request.query;
      if (after === assistant.revision) {
        const disconnected = new AbortController();
        const onClose = () => disconnected.abort();
        request.raw.once('close', onClose);
        try {
          await assistant.waitForChange(after, waitMs, disconnected.signal);
        } finally {
          request.raw.off('close', onClose);
        }
        // Nach dem Warten nie conversation rufen: ein alter Aufruf schlösse sonst das neue Buch.
        if (assistant.active(id) !== conversation) throw new BookNotOpenError();
      }

      return viewOf(id, conversation);
    },
  );

  app.post<{ Params: { id: string }; Body: { text: string; attachment: Attachment | null; consent: boolean; balance?: BalanceTarget | null } }>(
    '/api/books/:id/assistant/messages',
    {
      schema: {
        params: bookParams,
        body: messageBody,
        operationId: 'sendAssistantMessage',
        summary: 'Schickt eine Nachricht an den Assistenten, optional mit gewählten Zeilen des Kontoauszugs.',
        tags: ['assistant'],
        response: {
          200: { description: 'Die Ansicht nach dem Senden', $ref: 'AssistantView#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id } = request.params;
      const { text, attachment, consent, balance = null } = request.body;
      const conversation = conversationOf(id);
      // Ein Anhang und ein Differenzfall gehören nicht in dieselbe Nachricht.
      if (attachment !== null && balance !== null) throw new AssistantUnavailableError();
      const { db } = registry.get(id);
      const rows = attachment === null ? [] : rowsOf(id, attachment);
      // Der Fall wird vor der Zustimmung geprüft, damit eine abgelehnte Nachricht keine Freigabe setzt.
      const balanceCase = balance === null ? null : loadBalanceCase(db, balance);
      if (consent) {
        // Umsätze setzen die Nachricht voraus, daher gilt die Zustimmung zu Umsätzen auch für die Nachricht.
        grantConsent(db, 'mcp', 'message');
        if (attachment !== null) grantConsent(db, 'mcp', 'rows');
        if (balance !== null) grantConsent(db, 'mcp', 'balances');
        assistant.changed();
      }
      conversation.send(text, rows, balanceCase);
      return viewOf(id, conversation);
    },
  );

  app.post<{ Params: { id: string }; Body: { disconnect: boolean } }>(
    '/api/books/:id/assistant/clear',
    {
      schema: {
        params: bookParams,
        body: clearBody,
        operationId: 'clearAssistantChat',
        summary: 'Leert den Verlauf des Assistenten. Mit disconnect trennt sich außerdem der Agent.',
        tags: ['assistant'],
        response: { 200: { description: 'Die Ansicht nach dem Leeren', $ref: 'AssistantView#' }, ...errors(400, 401, 403, 404, 409) },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id } = request.params;
      const conversation = conversationOf(id);
      // Mit disconnect gehen auch die Kürzel verloren, damit der nächste Agent keine alten Namen sieht.
      conversation.clear(request.body.disconnect);
      if (request.body.disconnect) assistant.disconnectAgent();
      return viewOf(id, conversation);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/books/:id/assistant/cancel',
    {
      schema: {
        params: bookParams,
        operationId: 'cancelAssistantMessage',
        summary: 'Bricht die laufende Nachricht ab.',
        tags: ['assistant'],
        response: { 200: { description: 'Die Ansicht nach dem Abbruch', $ref: 'AssistantView#' }, ...errors(401, 403, 404, 409) },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id } = request.params;
      const conversation = conversationOf(id);
      conversation.cancel();
      return viewOf(id, conversation);
    },
  );

  app.post<{ Params: { id: string; messageId: string } }>(
    '/api/books/:id/assistant/messages/:messageId/discard',
    {
      schema: {
        params: messageParams,
        operationId: 'discardAssistantSuggestions',
        summary: 'Stellt die Zeilen vor dieser Nachricht her, soweit spätere Nachrichten sie nicht erneut geändert haben.',
        tags: ['assistant'],
        response: { 200: { description: 'Die Ansicht nach dem Verwerfen', $ref: 'AssistantView#' }, ...errors(401, 403, 404, 409) },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id, messageId } = request.params;
      const conversation = conversationOf(id);
      conversation.discard(messageId);
      return viewOf(id, conversation);
    },
  );

  app.put<{ Params: { id: string }; Body: DataScope }>(
    '/api/books/:id/assistant/scope',
    {
      schema: {
        params: bookParams,
        body: dataScope,
        operationId: 'setAssistantScope',
        summary: 'Speichert die Freigaben je Umsatzfeld für den Assistenten.',
        tags: ['assistant'],
        response: { 200: { description: 'Die Ansicht mit den neuen Freigaben', $ref: 'AssistantView#' }, ...errors(400, 401, 403, 404, 409) },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id } = request.params;
      const conversation = conversationOf(id);
      writeScope(registry.get(id).db, request.body);
      assistant.changed();
      return viewOf(id, conversation);
    },
  );

  app.delete<{ Params: { id: string; noteId: string } }>(
    '/api/books/:id/assistant/memory/:noteId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'noteId'],
          properties: { id: { type: 'string' }, noteId: { type: 'integer' } },
        },
        operationId: 'forgetAssistantNote',
        summary: 'Entfernt eine gemerkte Notiz des Assistenten. Der Verlauf bleibt unberührt.',
        tags: ['assistant'],
        response: { 200: { description: 'Die Ansicht ohne die Notiz', $ref: 'AssistantView#' }, ...errors(401, 403, 404, 409) },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id, noteId } = request.params;
      const conversation = conversationOf(id);
      const { db } = registry.get(id);
      if (!removeMemory(db, Number(noteId))) throw new NotFoundError('Die Notiz wurde nicht gefunden.');
      assistant.changed();
      return viewOf(id, conversation);
    },
  );

  app.post<{ Params: { id: string }; Body: { balance: BalanceTarget; text: string } }>(
    '/api/books/:id/assistant/balance-preview',
    {
      schema: {
        params: bookParams,
        body: balancePreviewBody,
        operationId: 'previewAssistantBalance',
        summary: 'Zeigt, was ein Differenzfall mit diesem Text an den Assistenten ginge. Ändert das Protokoll nicht.',
        tags: ['assistant'],
        response: { 200: { description: 'Die Vorschau des Differenzfalls', $ref: 'BalancePreview#' }, ...errors(400, 401, 403, 404, 409) },
      },
    },
    async (request): Promise<BalancePreview> => {
      const { id } = request.params;
      const { balance, text } = request.body;
      const conversation = conversationOf(id);
      const { db } = registry.get(id);
      const starts = caseStarts(db, balance);
      let full: BalanceCase | null = null;
      try {
        full = loadBalanceCase(db, balance);
      } catch (error) {
        if (!(error instanceof BalanceCaseTooLargeError)) throw error;
      }
      // Dieselbe Betragsart wie beim Senden: die Sperre des Gesprächs, sonst die Vorgabe des Buches.
      const names = conversation.names;
      const obscure = names.obscured ?? readObscure(db);
      // Die Nutzlast wird vor dem Text gebaut, damit die Namen Kürzel bekommen.
      const payload = full === null ? null : balanceCasePayload(full, names, obscure);
      const requested = balance.from ?? starts[0]!.month;
      const from = requested > balance.month ? balance.month : requested;
      return {
        from,
        count: starts.find((s) => s.month === from)?.count ?? 0,
        limit: CASE_LIMIT,
        tooLarge: full === null,
        starts,
        payload,
        outgoingText: names.outgoing(text, obscure),
      };
    },
  );

  app.put<{ Params: { id: string }; Body: { on: boolean } }>(
    '/api/books/:id/assistant/obscure',
    {
      schema: {
        params: bookParams,
        body: obscureBody,
        operationId: 'setAssistantObscure',
        summary: 'Speichert, ob Beträge für den Assistenten verschleiert werden.',
        tags: ['assistant'],
        response: { 200: { description: 'Die Ansicht mit der neuen Betragsart', $ref: 'AssistantView#' }, ...errors(400, 401, 403, 404, 409) },
      },
    },
    async (request): Promise<AssistantView> => {
      const { id } = request.params;
      const conversation = conversationOf(id);
      writeObscure(registry.get(id).db, request.body.on);
      assistant.changed();
      return viewOf(id, conversation);
    },
  );

  app.post<{ Params: { id: string }; Body: { attachment: Attachment; scope: DataScope } }>(
    '/api/books/:id/assistant/sample',
    {
      schema: {
        params: bookParams,
        body: sampleBody,
        operationId: 'getAssistantSample',
        summary: 'Zeigt, was mit diesen Freigaben vom Anhang an den Assistenten ginge. Ändert nichts.',
        tags: ['assistant'],
        response: { 200: { description: 'Anzahl, zurückgehaltene Zeilen und die erste Zeile', $ref: 'ScopeSample#' }, ...errors(400, 401, 403, 404, 409) },
      },
    },
    async (request): Promise<ScopeSample> => {
      const { id } = request.params;
      openBook(id);
      return scopeSample(rowsOf(id, request.body.attachment), request.body.scope);
    },
  );
};
