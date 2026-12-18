import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { checkHealth } from '../src/main/smoke';

test('checkHealth is true only for 200 with the token', async () => {
  const srv = http.createServer((req, res) => {
    res.statusCode = req.headers.authorization === 'Bearer t' ? 200 : 401;
    res.end('{}');
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  expect(await checkHealth(base, 't')).toBe(true);
  expect(await checkHealth(base, 'x')).toBe(false);
  srv.close();
  expect(await checkHealth(base, 't', 500)).toBe(false);
});
