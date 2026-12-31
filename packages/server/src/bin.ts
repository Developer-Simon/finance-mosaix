import { startFromEnv } from './main';

interface ParentPort {
  postMessage(m: unknown): void;
  on(e: 'message', cb: (e: { data: unknown }) => void): void;
}

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort;

async function main(): Promise<void> {
  let server;
  try {
    server = await startFromEnv(process.env);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    parentPort?.postMessage({ type: 'error', message });
    console.error(message);
    process.exit(1);
  }

  const shutdown = async (): Promise<void> => {
    await server.stop();
    process.exit(0);
  };

  if (parentPort) {
    parentPort.postMessage({ type: 'ready', port: server.port });
    parentPort.on('message', (e) => {
      const data = e.data as { type?: string } | null;
      if (data?.type === 'shutdown') void shutdown();
    });
  } else {
    // Erst die Signale anmelden: Nach der Bereit-Meldung darf der Aufrufer sofort beenden.
    process.on('SIGTERM', () => void shutdown());
    process.on('SIGINT', () => void shutdown());
    console.log(`MOSAIX_READY port=${server.port}`);
  }
}

void main();
