import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, test, vi } from 'vitest';
import { ServerStartError, launchServer, type ChildLike } from '../src/main/server-launcher';

class FakeChild extends EventEmitter implements ChildLike {
  stderr = new PassThrough();
  sent: unknown[] = [];
  kill = vi.fn(() => { this.emit('exit', null); return true; });
  postMessage(msg: unknown) { this.sent.push(msg); }
}
const start = (child: FakeChild, extra = {}) => launchServer({ entry: 'x.js', env: {}, fork: () => child, ...extra });

test('resolves with the port from the ready message', async () => {
  const child = new FakeChild();
  const p = start(child);
  child.emit('message', { type: 'ready', port: 4711 });
  expect((await p).port).toBe(4711);
});

test('rejects with the stderr tail when the server exits early', async () => {
  const child = new FakeChild();
  const p = start(child);
  child.stderr.write('corrupt_index: books.json\n');
  await new Promise((r) => setImmediate(r));
  child.emit('exit', 1);
  await expect(p).rejects.toMatchObject({ name: 'ServerStartError', stderrTail: expect.stringContaining('corrupt_index') });
});

test('forwards server errors to the app log', async () => {
  const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const child = new FakeChild();
  const p = start(child);
  child.emit('message', { type: 'ready', port: 1 });
  await p;
  child.stderr.write('TypeError: boom\n');
  await new Promise((r) => setImmediate(r));
  expect(write).toHaveBeenCalledWith('TypeError: boom\n');
  write.mockRestore();
});

test('rejects on an error message and on timeout', async () => {
  const a = new FakeChild();
  const pa = start(a);
  a.emit('message', { type: 'error', message: 'MOSAIX_TOKEN fehlt' });
  await expect(pa).rejects.toThrow('MOSAIX_TOKEN fehlt');
  const b = new FakeChild();
  await expect(start(b, { readyTimeoutMs: 30 })).rejects.toBeInstanceOf(ServerStartError);
  expect(b.kill).toHaveBeenCalled();
});

test('stop asks for shutdown and kills after the timeout', async () => {
  const polite = new FakeChild();
  const p1 = start(polite);
  polite.emit('message', { type: 'ready', port: 1 });
  const h1 = await p1;
  const stopped = h1.stop();
  expect(polite.sent).toEqual([{ type: 'shutdown' }]);
  polite.emit('exit', 0);
  await stopped;
  expect(polite.kill).not.toHaveBeenCalled();

  const stubborn = new FakeChild();
  stubborn.kill = vi.fn(() => true);
  const p2 = start(stubborn, { stopTimeoutMs: 30 });
  stubborn.emit('message', { type: 'ready', port: 2 });
  await (await p2).stop();
  expect(stubborn.kill).toHaveBeenCalled();
});
