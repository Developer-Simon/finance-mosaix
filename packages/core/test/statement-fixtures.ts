import fs from 'node:fs';
import path from 'node:path';
import { groupLines } from '../../anonymize/src/lines.ts';
import type { Line, PageText } from '../../anonymize/src/types.ts';
import type { BrokerDocument } from '../src/documents/types.ts';
import { readStatement } from '../src/statements/read.ts';
import { StatementRejectedError, type Rejection, type ParsedStatement } from '../src/statements/types.ts';

const FIXTURES = path.join(__dirname, 'fixtures', 'statements');

export function pdf(dir: string, name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, dir, name)));
}

// Zeilen aus den extrahierten Items (gleiche Gruppierung wie beim Lesen der PDF).
export function linesOf(dir: string, file: string): Line[] {
  const pages = JSON.parse(fs.readFileSync(path.join(FIXTURES, dir, file), 'utf8')) as PageText[];
  return pages.flatMap((page, i) => groupLines(page, i + 1));
}

// Ändert ein Item (Text "find") in der Zeile, deren Text "from" enthält.
export function mutate(lines: Line[], find: string, replace: string, from: string): void {
  const line = lines.find((l) => l.items.some((it) => it.str === find) && l.text.includes(from));
  if (line === undefined) throw new Error('Testzeile fehlt');
  const item = line.items.find((it) => it.str === find);
  if (item === undefined) throw new Error('Testitem fehlt');
  item.str = replace;
}

// Liefert die Ablehnung; wirft, wenn nichts abgelehnt wird.
export function rejectionOf(run: () => unknown): Rejection {
  try {
    run();
  } catch (err) {
    if (err instanceof StatementRejectedError) return err.rejection;
    throw err;
  }
  throw new Error('keine Ablehnung');
}

// Liest einen Beleg (Abrechnung, Depotauszug); wirft bei Ablehnung oder wenn es kein Beleg ist.
export async function readDocument(dir: string, name: string): Promise<BrokerDocument> {
  const result = await readStatement(pdf(dir, name));
  if (!result.ok) throw new Error(`abgelehnt: ${result.rejection.reason}`);
  if (result.kind !== 'document') throw new Error('kein Beleg');
  return result.document;
}

export async function readOk(dir: string, name: string): Promise<ParsedStatement> {
  const result = await readStatement(pdf(dir, name));
  if (!result.ok) throw new Error(`abgelehnt: ${result.rejection.reason}`);
  if (result.kind !== 'statement') throw new Error('keine Kontoauszug');
  return result.statement;
}
