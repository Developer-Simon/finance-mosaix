import path from 'node:path';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { BookRegistry } from '@mosaix/core';
import { registerAuth } from './auth';
import { registerErrorHandler } from './http-errors';
import { booksRoutes } from './routes/books';
import { ledgerRoutes } from './routes/ledger';
import { BookSessions } from './sessions';

export interface ServerOptions {
  registry: BookRegistry;
  token: string;
  version: string;
  staticDir?: string;
  devOrigin?: string;
  allowedHostnames?: string[];
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });

  if (opts.devOrigin) {
    await app.register(fastifyCors, {
      origin: [opts.devOrigin],
      allowedHeaders: ['authorization', 'content-type'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    });
  }

  registerAuth(app, {
    token: opts.token,
    allowedHostnames: opts.allowedHostnames ?? ['127.0.0.1', 'localhost'],
    ...(opts.devOrigin ? { devOrigin: opts.devOrigin } : {}),
  });
  registerErrorHandler(app);

  if (opts.staticDir) {
    await app.register(fastifyStatic, { root: path.resolve(opts.staticDir), prefix: '/' });
  }

  app.get('/api/health', async () => ({ ok: true, version: opts.version }));
  const sessions = new BookSessions(opts.registry);
  await app.register(booksRoutes, { registry: opts.registry, sessions });
  await app.register(ledgerRoutes, { registry: opts.registry, sessions });

  return app;
}
