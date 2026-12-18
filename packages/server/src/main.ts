import { BookRegistry } from '@mosaix/core';
import { buildServer } from './app';

export class ConfigError extends Error {}

export interface RunningServer {
  port: number;
  stop(): Promise<void>;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new ConfigError(`${name} ist nicht gesetzt`);
  return value;
}

export async function startFromEnv(env: NodeJS.ProcessEnv): Promise<RunningServer> {
  const dataDir = required(env, 'MOSAIX_DATA_DIR');
  const token = required(env, 'MOSAIX_TOKEN');
  if (token.length < 32) throw new ConfigError('MOSAIX_TOKEN muss mindestens 32 Zeichen lang sein');

  const host = env.MOSAIX_HOST || '127.0.0.1';
  const port = Number(env.MOSAIX_PORT || '0');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError('MOSAIX_PORT ist ungültig');
  }

  const registry = new BookRegistry(dataDir);
  const app = await buildServer({
    registry,
    token,
    version: env.MOSAIX_VERSION || '0.0.0-dev',
    ...(env.MOSAIX_STATIC_DIR ? { staticDir: env.MOSAIX_STATIC_DIR } : {}),
    ...(env.MOSAIX_DEV_ORIGIN ? { devOrigin: env.MOSAIX_DEV_ORIGIN } : {}),
  });

  await app.listen({ host, port });
  const address = app.server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;

  return {
    port: boundPort,
    async stop() {
      registry.closeAll();
      await app.close();
    },
  };
}
