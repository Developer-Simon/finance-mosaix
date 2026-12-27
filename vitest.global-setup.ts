import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VARS = ['TMPDIR', 'TMP', 'TEMP'] as const; // os.tmpdir() liest unter Windows TEMP und TMP

/**
 * Lenkt os.tmpdir() aller Tests in einen Sammelordner und löscht ihn am Ende des Laufs.
 * Der Name bleibt kurz, weil Tests darunter Unix-Sockets anlegen (Pfadlänge höchstens rund 107 Zeichen).
 */
export default function setup(): () => void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-test-'));
  const previous = VARS.map((name) => [name, process.env[name]] as const);
  for (const name of VARS) process.env[name] = root;

  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
      // Unter Windows können noch offene Datenbanken das Löschen sperren; der Lauf soll daran nicht scheitern.
      console.warn(`Temporärer Testordner bleibt liegen: ${root}`, error);
    }
  };
}
