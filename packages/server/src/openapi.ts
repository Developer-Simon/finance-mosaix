import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BookRegistry } from '@mosaix/core';
import { buildServer } from './app';

/** Baut den Server mit temporärem Datenverzeichnis und gibt die OpenAPI-Beschreibung zurück. */
export async function generateOpenApi(): Promise<Record<string, unknown>> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-openapi-'));
  try {
    const app = await buildServer({
      registry: new BookRegistry(dataDir),
      token: 'x'.repeat(64),
      version: 'openapi',
    });
    await app.ready();
    const spec = app.swagger() as Record<string, unknown>;
    await app.close();
    return JSON.parse(JSON.stringify(spec)) as Record<string, unknown>;
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}
