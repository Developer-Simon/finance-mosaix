// Ersatz für Unix-Sockets, wenn die Sandbox sie sperrt: TCP auf localhost, der Port steht in einer Datei am Socket-Pfad.
import fs from 'node:fs';
import net from 'node:net';
import { inject } from 'vitest';

if (!inject('unixSockets')) {
  const isPath = (a: unknown): a is string => typeof a === 'string' && a.includes('/');
  const { listen, close } = net.Server.prototype;
  const connect = net.connect;
  const owned = new WeakMap<net.Server, string>();
  net.Server.prototype.listen = function (this: net.Server, first: unknown, ...rest: unknown[]) {
    if (!isPath(first)) return Reflect.apply(listen, this, [first, ...rest]);
    if (fs.existsSync(first)) {
      process.nextTick(() => this.emit('error', Object.assign(new Error(`listen EADDRINUSE ${first}`), { code: 'EADDRINUSE' })));
      return this;
    }
    // Vor dem Callback von listen: der Listener setzt dort die Rechte der Datei.
    this.once('listening', () => {
      fs.writeFileSync(first, String((this.address() as net.AddressInfo).port));
      owned.set(this, first);
    });
    return Reflect.apply(listen, this, [0, '127.0.0.1', ...rest]);
  } as typeof listen;
  net.Server.prototype.close = function (this: net.Server, callback?: (err?: Error) => void) {
    const file = owned.get(this);
    if (file) {
      owned.delete(this);
      fs.rmSync(file, { force: true });
    }
    return close.call(this, callback);
  };
  net.connect = ((first: unknown, ...rest: unknown[]) => {
    if (!isPath(first)) return Reflect.apply(connect, net, [first, ...rest]);
    let port = 1;   // ohne Datei: Verbindung wird abgelehnt, wie bei einem toten Socket
    try { port = Number(fs.readFileSync(first, 'utf8')) || 1; } catch { /* kein Socket */ }
    return Reflect.apply(connect, net, [port, '127.0.0.1', ...rest]);
  }) as typeof net.connect;
}
