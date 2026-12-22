import type { FastifyPluginAsync } from 'fastify';
import { BookNotFoundError, BookNotOpenError, NotFoundError, type BookRegistry } from '@mosaix/core';
import {
  attachRows, grantConsent, hasConsent, readMemory, readScope, removeMemory, scopeSample, writeScope,
  type AttachedRow, type Conversation, type ConversationEntry, type DataScope, type MemoryNote, type RowSuggestion, type ScopeSample,
} from '@mosaix/core/assistant';
import { planStatements, type AccountChoices } from '@mosaix/core/statements';
import type { AssistantHub, AssistantStatus } from '../assistant/hub';
import type { BookSessions } from '../sessions';
import { dataScope, errorResponses as errors } from '../schemas';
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
  entries: ConversationEntry[];
  discardable: string[];                                // Nachrichten-Ids mit canDiscard
  suggestions: ({ key: string } & RowSuggestion)[];
  scope: DataScope;
  consent: { message: boolean; rows: boolean };         // hasConsent(db, 'mcp', level)
  memory: MemoryNote[];                                 // gemerkte Notizen des Buches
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
  },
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
    const entries = [...conversation.entries];
    return {
      revision: assistant.revision,
      status: assistant.status(),
      busy: conversation.busy,
      entries,
      discardable: entries.flatMap((e) => (e.type === 'user' && conversation.canDiscard(e.id) ? [e.id] : [])),
      suggestions: [...conversation.suggestions()].map(([key, suggestion]) => ({ key, ...suggestion })),
      scope: readScope(db),
      consent: { message: hasConsent(db, 'mcp', 'message'), rows: hasConsent(db, 'mcp', 'rows') },
      memory: readMemory(db),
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

  app.post<{ Params: { id: string }; Body: { text: string; attachment: Attachment | null; consent: boolean } }>(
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
      const { text, attachment, consent } = request.body;
      const conversation = conversationOf(id);
      const rows = attachment === null ? [] : rowsOf(id, attachment);
      if (consent) {
        // Umsätze setzen die Nachricht voraus, daher gilt die Zustimmung zu Umsätzen auch für die Nachricht.
        const { db } = registry.get(id);
        grantConsent(db, 'mcp', 'message');
        if (attachment !== null) grantConsent(db, 'mcp', 'rows');
        assistant.changed();
      }
      conversation.send(text, rows);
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
      conversation.clear();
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
