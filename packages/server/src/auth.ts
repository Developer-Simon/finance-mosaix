import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export interface AuthOptions {
  token: string;
  allowedHostnames: string[];
  devOrigin?: string;
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const received = Buffer.from(header ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function registerAuth(app: FastifyInstance, opts: AuthOptions): void {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!opts.allowedHostnames.includes(request.hostname)) {
      return reply.status(403).send({ error: 'forbidden_host' });
    }
    const pathname = request.url.split('?')[0] ?? '';
    const isApi = pathname === '/api' || pathname.startsWith('/api/');
    if (!isApi) return;
    if (request.method === 'OPTIONS' && opts.devOrigin && request.headers.origin === opts.devOrigin) return;
    if (!tokenMatches(request.headers.authorization, opts.token)) {
      return reply.status(401).send({ error: 'unauthorized' });
    }
  });
}
