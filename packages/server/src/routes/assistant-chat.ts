import type { FastifyPluginAsync } from 'fastify';
import { BookNotFoundError, BookNotOpenError, type BookRegistry } from '@mosaix/core';
import { hasConsent, readScope, type ConversationEntry, type DataScope } from '@mosaix/core/assistant';
import type { AssistantHub, AssistantStatus } from '../assistant/hub';
import { errorResponses as errors } from '../schemas';

export interface AssistantChatRoutesOptions {
  registry: BookRegistry;
  assistant: AssistantHub;
  waitMs?: number;
}

export interface AssistantView {
  revision: number;
  status: AssistantStatus;
  busy: boolean;
  entries: ConversationEntry[];
  discardable: string[];                                // Nachrichten-Ids mit canDiscard
  suggestions: { key: string; categoryId: number }[];
  scope: DataScope;
  consent: boolean;                                     // hasConsent(db, 'mcp')
}

const WAIT_MS = 25_000;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const viewQuery = {
  type: 'object',
  additionalProperties: false,
  properties: { after: { type: 'integer' } },
} as const;

export const assistantChatRoutes: FastifyPluginAsync<AssistantChatRoutesOptions> = async (app, opts) => {
  const { registry, assistant, waitMs = WAIT_MS } = opts;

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
      // Ein unbekanntes Buch ist 404, ein geschlossenes 409 (aus conversation).
      if (!registry.list().some((book) => book.id === id)) throw new BookNotFoundError();
      const conversation = assistant.conversation(id);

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

      const { db } = registry.get(id);
      const entries = [...conversation.entries];
      return {
        revision: assistant.revision,
        status: assistant.status(),
        busy: conversation.busy,
        entries,
        discardable: entries.flatMap((e) => (e.type === 'user' && conversation.canDiscard(e.id) ? [e.id] : [])),
        suggestions: [...conversation.suggestions()].map(([key, categoryId]) => ({ key, categoryId })),
        scope: readScope(db),
        consent: hasConsent(db, 'mcp'),
      };
    },
  );
};
