import { expect, test, vi } from 'vitest';
import { ApiError, createApi } from '../../src/renderer/src/api/client';

test('sends the token and maps errors', async () => {
  const fetchFn = vi.fn(async (url: string) =>
    url.endsWith('/api/books')
      ? new Response(JSON.stringify([]), { status: 200 })
      : new Response(JSON.stringify({ error: 'wrong_password', message: 'Falsches Passwort' }), { status: 401 }));
  const api = createApi({ apiBase: 'http://127.0.0.1:1', token: 'tok' }, fetchFn as unknown as typeof fetch);
  expect(await api.listBooks()).toEqual([]);
  const [url, init] = fetchFn.mock.calls[0]! as unknown as [string, RequestInit];
  expect(url).toBe('http://127.0.0.1:1/api/books');
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok');
  const err = await api.openBook('tresor', 'x').catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({ status: 401, code: 'wrong_password' });
});
