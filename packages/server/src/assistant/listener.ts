import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import type { Endpoint } from './endpoint';

export interface Listener { close(): Promise<void> }

const MAX_HELLO_BYTES = 200;
const HELLO_TIMEOUT_MS = 2000;

/**
 * Lauscht auf dem Socket. onConnection bekommt den Socket erst nach geprüftem Geheimnis;
 * Bytes nach dem Zeilenende stehen dann wieder vorn im Stream und müssen sofort gelesen werden.
 */
export function listen(endpoint: Endpoint, onConnection: (socket: net.Socket) => void): Promise<Listener> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    readHello(socket, endpoint.secret, () => onConnection(socket));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(endpoint.socketPath, () => {
      server.off('error', reject);
      // Ein späterer Fehler beim Annehmen darf die App nicht beenden.
      server.on('error', () => {});
      if (process.platform !== 'win32') fs.chmodSync(endpoint.socketPath, 0o600);
      resolve({
        close: () => new Promise<void>((done) => {
          for (const socket of sockets) socket.destroy();
          server.close(() => done());
        }),
      });
    });
  });
}

/** Liest die erste Zeile; bei falschem Geheimnis oder zu langer Zeile wird der Socket ohne Antwort geschlossen. */
function readHello(socket: net.Socket, secret: string, accept: () => void): void {
  let buffered = Buffer.alloc(0);
  const reject = () => { clearTimeout(timer); socket.destroy(); };
  const timer = setTimeout(reject, HELLO_TIMEOUT_MS);
  socket.once('close', () => clearTimeout(timer));
  const onData = (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    const end = buffered.indexOf(0x0a);
    if (end === -1 ? buffered.length > MAX_HELLO_BYTES : end > MAX_HELLO_BYTES) return reject();
    if (end === -1) return;
    socket.off('data', onData);
    clearTimeout(timer);
    if (!sameSecret(buffered.subarray(0, end), secret)) return socket.destroy();
    if (end + 1 < buffered.length) socket.unshift(buffered.subarray(end + 1));
    accept();
  };
  socket.on('data', onData);
}

function sameSecret(line: Buffer, secret: string): boolean {
  const expected = Buffer.from(secret);
  return line.length === expected.length && timingSafeEqual(line, expected);
}
