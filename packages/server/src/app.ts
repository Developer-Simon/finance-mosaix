import path from 'node:path';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fastifySwagger from '@fastify/swagger';
import Fastify, { type FastifyInstance } from 'fastify';
import type { BookRegistry } from '@mosaix/core';
import { AssistantHub } from './assistant/hub';
import { registerAuth } from './auth';
import { registerErrorHandler } from './http-errors';
import { registerSchemas, API_VERSION } from './schemas';
import { useLeanSerializers } from './serializer';
import { booksRoutes } from './routes/books';
import { ledgerRoutes } from './routes/ledger';
import { balanceRoutes } from './routes/balances';
import { depositRoutes } from './routes/deposits';
import { portfolioRoutes } from './routes/portfolio';
import { importRoutes } from './routes/imports';
import { statementRoutes } from './routes/statements';
import { suggestionRoutes } from './routes/suggestions';
import { exportRoutes } from './routes/exports';
import { reportRoutes } from './routes/reports';
import { assistantRoutes } from './routes/assistant';
import { assistantChatRoutes } from './routes/assistant-chat';
import { BookSessions } from './sessions';

export interface ServerOptions {
  registry: BookRegistry;
  token: string;
  version: string;
  staticDir?: string;
  devOrigin?: string;
  allowedHostnames?: string[];
  /** Uhr für die Sitzungen; in Tests einspeisbar. */
  now?: () => number;
  /** Assistent; ohne ihn ist er nicht verfügbar. */
  assistant?: AssistantHub;
  /** Höchste Wartezeit der Gesprächsabfrage; in Tests einspeisbar. */
  assistantWaitMs?: number;
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
  // Vor dem ersten register, damit alle Plugins den Compiler erben.
  useLeanSerializers(app);

  if (opts.devOrigin) {
    await app.register(fastifyCors, {
      origin: [opts.devOrigin],
      allowedHeaders: ['authorization', 'content-type', 'x-file-name'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    });
  }

  registerAuth(app, {
    token: opts.token,
    allowedHostnames: opts.allowedHostnames ?? ['127.0.0.1', 'localhost'],
    ...(opts.devOrigin ? { devOrigin: opts.devOrigin } : {}),
  });
  registerErrorHandler(app);
  // Excel-Uploads kommen als Rohbytes; das Größenlimit steht an der Upload-Route.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  // Swagger vor den Routen registrieren, damit ihre Schemas in die Beschreibung einfließen.
  // Keine UI und keine Route für die Beschreibung: sie liegt als openapi.json im Repo.
  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Finance mosaix API', version: API_VERSION },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
      security: [{ bearer: [] }],
    },
    refResolver: {
      buildLocalReference: (json, _baseUri, _fragment, i) => (json.$id as string | undefined) ?? `def-${i}`,
    },
  });
  registerSchemas(app);

  if (opts.staticDir) {
    await app.register(fastifyStatic, { root: path.resolve(opts.staticDir), prefix: '/' });
  }

  app.get('/api/health', {
    schema: {
      operationId: 'getHealth',
      summary: 'Prüft, ob der Server läuft, und liefert seine Version.',
      tags: ['system'],
      response: {
        200: {
          description: 'Der Server läuft',
          type: 'object',
          required: ['ok', 'version'],
          additionalProperties: false,
          properties: { ok: { type: 'boolean' }, version: { type: 'string' } },
        },
        401: { description: 'Token fehlt oder ist ungültig', $ref: 'Error#' },
        403: { description: 'Host nicht erlaubt', $ref: 'Error#' },
      },
    },
  }, async () => ({ ok: true, version: opts.version }));
  const assistant = opts.assistant ?? new AssistantHub({ registry: opts.registry, dataDir: '', launch: null, version: opts.version });
  const sessions = new BookSessions(opts.registry, opts.now, (bookId) => assistant.dropBook(bookId));
  await app.register(booksRoutes, { registry: opts.registry, sessions });
  await app.register(ledgerRoutes, { registry: opts.registry, sessions });
  await app.register(balanceRoutes, { registry: opts.registry, sessions });
  await app.register(depositRoutes, {
    registry: opts.registry,
    sessions,
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
  await app.register(portfolioRoutes, {
    registry: opts.registry,
    sessions,
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
  await app.register(importRoutes, { registry: opts.registry, sessions });
  await app.register(statementRoutes, {
    registry: opts.registry,
    sessions,
    onRowsReset: (bookId) => assistant.active(bookId)?.releaseRows(),
  });
  await app.register(suggestionRoutes, { registry: opts.registry, sessions });
  await app.register(reportRoutes, {
    registry: opts.registry,
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
  await app.register(exportRoutes, { registry: opts.registry });
  await app.register(assistantRoutes, { assistant });
  await app.register(assistantChatRoutes, {
    registry: opts.registry,
    assistant,
    sessions,
    ...(opts.assistantWaitMs === undefined ? {} : { waitMs: opts.assistantWaitMs }),
  });

  return app;
}
