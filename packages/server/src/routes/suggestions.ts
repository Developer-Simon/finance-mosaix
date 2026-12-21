import type { FastifyPluginAsync } from 'fastify';
import type { BookRegistry } from '@mosaix/core';
import {
  createSuggestionRule, deleteSuggestionRule, disableParty, listSuggestionRules, updateSuggestionRule, type RuleInput,
} from '@mosaix/core/suggestions';
import type { BookSessions } from '../sessions';
import { errorResponses as errors } from '../schemas';

export interface SuggestionRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
}

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const ruleParams = {
  type: 'object',
  required: ['id', 'ruleId'],
  properties: { id: { type: 'string' }, ruleId: { type: 'integer' } },
} as const;

const ruleBody = { $ref: 'RuleInput#' } as const;

const disableBody = {
  type: 'object',
  required: ['key'],
  additionalProperties: false,
  properties: { key: { type: 'string' } },
} as const;

type BookParams = { Params: { id: string } };
type RuleParams = { Params: { id: string; ruleId: number } };

export const suggestionRoutes: FastifyPluginAsync<SuggestionRoutesOptions> = async (app, opts) => {
  const { registry } = opts;

  // Buch-Zugriff: wirft BookNotOpenError (409), wenn das Buch nicht offen ist.
  const db = (id: string) => registry.get(id).db;

  app.get<BookParams>(
    '/api/books/:id/suggestion-rules',
    {
      schema: {
        params: bookParams,
        operationId: 'listSuggestionRules',
        summary: 'Listet die festen Regeln, die gelernten Gegenparteien und die abgeschalteten Gegenparteien.',
        tags: ['suggestions'],
        response: {
          200: { description: 'Regeln, gelernte Einträge und abgeschaltete Gegenparteien', $ref: 'RuleOverview#' },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => listSuggestionRules(db(request.params.id)),
  );

  app.post<BookParams & { Body: RuleInput }>(
    '/api/books/:id/suggestion-rules',
    {
      schema: {
        params: bookParams,
        body: ruleBody,
        operationId: 'createSuggestionRule',
        summary: 'Legt eine feste Regel an. Sie braucht ein Suchwort und einen Text oder eine Kategorie.',
        tags: ['suggestions'],
        response: {
          201: { description: 'Die angelegte Regel', $ref: 'SuggestionRule#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => reply.status(201).send(createSuggestionRule(db(request.params.id), request.body)),
  );

  app.put<RuleParams & { Body: RuleInput }>(
    '/api/books/:id/suggestion-rules/:ruleId',
    {
      schema: {
        params: ruleParams,
        body: ruleBody,
        operationId: 'updateSuggestionRule',
        summary: 'Ändert eine feste Regel.',
        tags: ['suggestions'],
        response: {
          200: { description: 'Die geänderte Regel', $ref: 'SuggestionRule#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => updateSuggestionRule(db(request.params.id), request.params.ruleId, request.body),
  );

  app.delete<RuleParams>(
    '/api/books/:id/suggestion-rules/:ruleId',
    {
      schema: {
        params: ruleParams,
        operationId: 'deleteSuggestionRule',
        summary: 'Löscht eine feste Regel. Bei einer abgeschalteten Gegenpartei ist sie danach wieder aktiv.',
        tags: ['suggestions'],
        response: {
          204: { description: 'Gelöscht' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      deleteSuggestionRule(db(request.params.id), request.params.ruleId);
      return reply.status(204).send();
    },
  );

  app.post<BookParams & { Body: { key: string } }>(
    '/api/books/:id/suggestion-rules/disabled',
    {
      schema: {
        params: bookParams,
        body: disableBody,
        operationId: 'disableSuggestions',
        summary: 'Schaltet die Vorschläge für eine Gegenpartei ab. Ein zweites Mal liefert denselben Eintrag.',
        tags: ['suggestions'],
        response: {
          201: {
            description: 'Der Eintrag der abgeschalteten Gegenpartei',
            type: 'object',
            required: ['id', 'key'],
            additionalProperties: false,
            properties: { id: { type: 'integer' }, key: { type: 'string' } },
          },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request, reply) => reply.status(201).send(disableParty(db(request.params.id), request.body.key)),
  );
};
