import type { FastifyPluginAsync } from 'fastify';
import type { BookRegistry } from '@mosaix/core';
import type { BookSessions } from '../sessions';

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

  app.get('/api/books', async () => registry.list());

  app.post<{ Body: { name: string; password: string | null } }>(
    '/api/books',
    { schema: { body: createBodySchema } },
    async (request, reply) => {
      const info = registry.create(request.body);
      return reply.status(201).send(info);
    },
  );

  app.post<{ Params: { id: string }; Body: { password: string | null } }>(
    '/api/books/:id/open',
    { schema: { params: idParamsSchema, body: passwordOnlyBodySchema } },
    async (request) => registry.open(request.params.id, request.body.password),
  );

  app.post<{ Params: { id: string } }>(
    '/api/books/:id/close',
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      registry.close(request.params.id);
      sessions.drop(request.params.id);
      return reply.status(204).send();
    },
  );

  app.put<{ Params: { id: string }; Body: { password: string | null } }>(
    '/api/books/:id/password',
    { schema: { params: idParamsSchema, body: passwordOnlyBodySchema } },
    async (request, reply) => {
      registry.setPassword(request.params.id, request.body.password);
      sessions.drop(request.params.id);
      return reply.status(204).send();
    },
  );
};
