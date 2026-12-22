import type { FastifyPluginAsync } from 'fastify';
import type { BookRegistry } from '@mosaix/core';
import type { BookSessions } from '../sessions';
import { errorResponses as errors } from '../schemas';

export interface BooksRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
}

const passwordSchema = { type: ['string', 'null'] } as const;

const createBodySchema = {
  type: 'object',
  required: ['name', 'password'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    password: passwordSchema,
  },
} as const;

const passwordOnlyBodySchema = {
  type: 'object',
  required: ['password'],
  additionalProperties: false,
  properties: { password: passwordSchema },
} as const;

const idParamsSchema = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

export const booksRoutes: FastifyPluginAsync<BooksRoutesOptions> = async (app, opts) => {
  const { registry, sessions } = opts;

  app.get(
    '/api/books',
    {
      schema: {
        operationId: 'listBooks',
        summary: 'Listet alle Bücher im Datenverzeichnis.',
        tags: ['books'],
        response: {
          200: { description: 'Alle Bücher', type: 'array', items: { $ref: 'BookInfo#' } },
          ...errors(401, 403),
        },
      },
    },
    async () => registry.list(),
  );

  app.post<{ Body: { name: string; password: string | null } }>(
    '/api/books',
    {
      schema: {
        body: createBodySchema,
        operationId: 'createBook',
        summary: 'Legt ein neues Buch an, optional mit Passwort.',
        tags: ['books'],
        response: {
          201: { description: 'Das angelegte Buch', $ref: 'BookInfo#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request, reply) => {
      const info = registry.create(request.body);
      return reply.status(201).send(info);
    },
  );

  app.post<{ Params: { id: string }; Body: { password: string | null } }>(
    '/api/books/:id/open',
    {
      schema: {
        params: idParamsSchema,
        body: passwordOnlyBodySchema,
        operationId: 'openBook',
        summary: 'Öffnet ein Buch; bei verschlüsselten Büchern ist das Passwort nötig.',
        tags: ['books'],
        response: {
          200: { description: 'Das geöffnete Buch', $ref: 'BookInfo#' },
          ...errors(400, 401, 403, 404, 409, 423),
        },
      },
    },
    async (request) => registry.open(request.params.id, request.body.password),
  );

  app.post<{ Params: { id: string } }>(
    '/api/books/:id/close',
    {
      schema: {
        params: idParamsSchema,
        operationId: 'closeBook',
        summary: 'Schließt ein offenes Buch und verwirft seine Undo-Historie.',
        tags: ['books'],
        response: { 204: { description: 'Buch geschlossen' }, ...errors(401, 403) },
      },
    },
    async (request, reply) => {
      registry.close(request.params.id);
      sessions.closeBook(request.params.id);
      return reply.status(204).send();
    },
  );

  app.put<{ Params: { id: string }; Body: { password: string | null } }>(
    '/api/books/:id/password',
    {
      schema: {
        params: idParamsSchema,
        body: passwordOnlyBodySchema,
        operationId: 'setBookPassword',
        summary: 'Setzt, ändert oder entfernt (null) das Passwort eines offenen Buches.',
        tags: ['books'],
        response: { 204: { description: 'Passwort gesetzt' }, ...errors(400, 401, 403, 409) },
      },
    },
    async (request, reply) => {
      registry.setPassword(request.params.id, request.body.password);
      sessions.closeBook(request.params.id);
      return reply.status(204).send();
    },
  );
};
