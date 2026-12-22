import fs from 'node:fs';
import net from 'node:net';
import type { Readable, Writable } from 'node:stream';

const OFF_MESSAGE = 'Finance mosaix is not running or the assistant is switched off.\n';

/** Reicht stdin und stdout an den Socket der App durch; gibt den Exit-Code zurück. */
export function runProxy(opts: { connectionFile: string; stdin: Readable; stdout: Writable; stderr: Writable }): Promise<number> {
  let connection: { socketPath: string; secret: string };
  try {
    connection = JSON.parse(fs.readFileSync(opts.connectionFile, 'utf8'));
  } catch {
    opts.stderr.write(OFF_MESSAGE);
    return Promise.resolve(1);
  }
  return new Promise((resolve) => {
    const socket = net.connect(connection.socketPath);
    let connected = false;
    let settled = false;
    const done = (code: number) => {
      if (settled) return;
      settled = true;
      resolve(code);
    };
    socket.once('connect', () => {
      connected = true;
      socket.write(`${connection.secret}\n`);
      opts.stdin.pipe(socket);
      socket.pipe(opts.stdout);
    });
    socket.on('error', () => {
      if (connected) return done(0);
      opts.stderr.write(OFF_MESSAGE);
      done(1);
    });
    socket.on('close', () => done(0));
  });
}
