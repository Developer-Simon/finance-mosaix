// Prüft einmal vor dem Testlauf, ob der Prozess Unix-Sockets anlegen darf (Sandbox sperrt sie).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    unixSockets: boolean;
  }
}

async function canListenOnUnixSocket(): Promise<boolean> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'socket-probe-'));
  const file = path.join(dir, 'probe.sock');
  try {
    await new Promise<void>((resolve, reject) => {
      const server = net.createServer();
      server.once('error', reject);
      server.listen(file, () => server.close(() => resolve()));
    });
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EPERM' || code === 'EACCES') return false;
    throw error;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const ok = process.platform === 'win32' ? true : await canListenOnUnixSocket();
  if (!ok) {
    if (process.env.CI) {
      throw new Error('Unix-Sockets sind in der CI gesperrt. Die Socket-Tests brauchen echte Sockets.');
    }
    console.warn('Unix-Sockets gesperrt: Socket-Tests laufen über TCP 127.0.0.1.');
  }
  project.provide('unixSockets', ok);
}
