export interface ChildLike {
  on(event: 'message', cb: (msg: unknown) => void): void;
  on(event: 'exit', cb: (code: number | null) => void): void;
  postMessage(msg: unknown): void;
  kill(): boolean;
  stderr?: NodeJS.ReadableStream | null;
}

export type ForkFn = (entry: string, env: Record<string, string>) => ChildLike;

export class ServerStartError extends Error {
  constructor(message: string, readonly stderrTail: string) {
    super(message);
    this.name = 'ServerStartError';
  }
}

export interface ServerHandle {
  port: number;
  stop(): Promise<void>;
}

const STDERR_TAIL_CHARS = 4000;

export function launchServer(opts: {
  entry: string;
  env: Record<string, string>;
  fork: ForkFn;
  readyTimeoutMs?: number;
  stopTimeoutMs?: number;
}): Promise<ServerHandle> {
  const readyTimeoutMs = opts.readyTimeoutMs ?? 15000;
  const stopTimeoutMs = opts.stopTimeoutMs ?? 5000;
  const child = opts.fork(opts.entry, opts.env);

  let stderrBuf = '';
  child.stderr?.on('data', (chunk: unknown) => {
    stderrBuf = (stderrBuf + String(chunk)).slice(-STDERR_TAIL_CHARS);
    // Ohne Weitergabe bleibt der Stacktrace eines 500ers unsichtbar.
    process.stderr.write(String(chunk));
  });
  const tail = () => stderrBuf;

  let exited = false;
  let settled = false;
  let stopPromise: Promise<void> | undefined;

  const stop = (): Promise<void> => {
    stopPromise ??= new Promise<void>((resolve) => {
      if (exited) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, stopTimeoutMs);
      child.on('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.postMessage({ type: 'shutdown' });
    });
    return stopPromise;
  };

  return new Promise<ServerHandle>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new ServerStartError('Server antwortet nicht', tail()));
    }, readyTimeoutMs);

    child.on('message', (msg) => {
      if (settled) return;
      const m = msg as { type?: string; port?: number; message?: string } | null;
      if (m?.type === 'ready' && typeof m.port === 'number') {
        settled = true;
        clearTimeout(timer);
        resolve({ port: m.port, stop });
      } else if (m?.type === 'error') {
        settled = true;
        clearTimeout(timer);
        child.kill();
        reject(new ServerStartError(String(m.message), tail()));
      }
    });

    child.on('exit', (code) => {
      exited = true;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new ServerStartError(`Server beendet (Code ${code})`, tail()));
    });
  });
}
