import path from 'node:path';
import type { AnonymizeResult, anonymizeStatement } from '@mosaix/anonymize';

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_NAMES = 10;
const MAX_NAME_LENGTH = 100;
const ISSUE_BASE =
  'https://github.com/Developer-Simon/finance-mosaix/issues/new?template=bank-sample.md&title=';
// Ordner-Id: Millisekunden seit Epoche, optional mit Kollisions-Suffix "-2", "-3", ...
const FOLDER_PATTERN = /^(\d+)(?:-\d+)?$/;

export type AnonymizeReply =
  | { ok: true; layout: string; replacements: number; folder: string }
  | { ok: false; reason: 'leak'; leaks: number }
  | { ok: false; reason: 'no-text' | 'unreadable' | 'too-large' | 'not-pdf' | 'bad-input' };

export interface AnonymizeDeps {
  anonymize: typeof anonymizeStatement;
  submissionsDir: string;
  now(): number;
  mkdir(dir: string): Promise<void>;
  writeFile(file: string, data: Uint8Array | string): Promise<void>;
  rm(dir: string): Promise<void>;
  listDir(dir: string): Promise<string[]>;
  openExternal(url: string): Promise<void>;
  showItem(path: string): void;
}

export function issueUrl(id: string): string {
  return ISSUE_BASE + encodeURIComponent(`Bank sample: statement-${id}.anon.pdf`);
}

// Magic Bytes "%PDF" am Anfang.
function startsWithPdfMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

// Namen: getrimmt, leere verworfen, höchstens 10 Einträge zu je 100 Zeichen. null bei falschem Typ.
function parseNames(names: unknown): string[] | null {
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) return null;
  return (names as string[])
    .map((n) => n.trim())
    .filter((n) => n.length > 0)
    .slice(0, MAX_NAMES)
    .map((n) => n.slice(0, MAX_NAME_LENGTH));
}

export function createAnonymizeHandlers(deps: AnonymizeDeps) {
  // Absolute Ordnerpfade, die der Handler selbst ausgeliefert hat. Nur diese nehmen reveal/discard/openIssue an.
  const delivered = new Set<string>();
  // Ids, die ein laufender Aufruf schon belegt hat (vor dem Schreiben), gegen Kollisionen bei Parallelaufrufen.
  const reserved = new Set<string>();
  // Bericht des letzten Lecks; nur im Speicher, nie geschrieben und nie an den Renderer gegeben.
  let report: string | null = null;

  function ownFolder(folder: unknown): string {
    if (typeof folder !== 'string' || !delivered.has(folder)) throw new TypeError('unknown submission folder');
    return folder;
  }

  // Prüfung und Reservierung liegen ohne await dazwischen, damit parallele Aufrufe nie dieselbe Id bekommen.
  async function reserveId(): Promise<string> {
    const base = String(deps.now());
    const listed = new Set(await deps.listDir(deps.submissionsDir));
    const active = new Set([...delivered].map((dir) => path.basename(dir)));
    let id = base;
    for (let n = 2; listed.has(id) || active.has(id) || reserved.has(id); n++) id = `${base}-${n}`;
    reserved.add(id);
    return id;
  }

  async function anonymize(bytes: unknown, names: unknown): Promise<AnonymizeReply> {
    if (!(bytes instanceof Uint8Array)) return { ok: false, reason: 'bad-input' };
    const list = parseNames(names);
    if (list === null) return { ok: false, reason: 'bad-input' };
    if (bytes.byteLength > MAX_BYTES) return { ok: false, reason: 'too-large' };
    if (!startsWithPdfMagic(bytes)) return { ok: false, reason: 'not-pdf' };

    // Fehler der Anonymisierung werden nicht weitergegeben: sie könnten Dokumentinhalte enthalten.
    let result: AnonymizeResult;
    try {
      result = await deps.anonymize(bytes, { names: list });
    } catch {
      report = null;
      return { ok: false, reason: 'unreadable' };
    }
    if (!result.ok) {
      if (result.reason === 'leak') {
        report = result.report;
        return { ok: false, reason: 'leak', leaks: result.leaks };
      }
      report = null;
      return { ok: false, reason: result.reason };
    }
    report = null;

    const id = await reserveId();
    const folder = path.join(deps.submissionsDir, id);
    const stem = path.join(folder, `statement-${id}.anon`);
    try {
      await deps.mkdir(folder);
      await deps.writeFile(`${stem}.pdf`, result.pdf);
      await deps.writeFile(`${stem}.items.json`, JSON.stringify(result.items));
      await deps.writeFile(`${stem}.layout.txt`, result.layout);
    } catch (err) {
      reserved.delete(id);
      await deps.rm(folder).catch(() => {});
      throw err;
    }
    reserved.delete(id);
    delivered.add(folder);
    return { ok: true, layout: result.layout, replacements: result.replacements, folder };
  }

  function reveal(folder: unknown): void {
    deps.showItem(ownFolder(folder));
  }

  async function discard(folder: unknown): Promise<void> {
    const dir = ownFolder(folder);
    delivered.delete(dir);
    await deps.rm(dir);
  }

  async function openIssue(folder: unknown): Promise<void> {
    const dir = ownFolder(folder);
    await deps.openExternal(issueUrl(path.basename(dir)));
  }

  // Löscht Ordner mit Zeitstempel-Id, die älter als maxAgeMs sind. Fremde Einträge bleiben unberührt.
  async function cleanup(maxAgeMs: number): Promise<void> {
    const now = deps.now();
    for (const name of await deps.listDir(deps.submissionsDir)) {
      const match = FOLDER_PATTERN.exec(name);
      if (!match || now - Number(match[1]) <= maxAgeMs) continue;
      const dir = path.join(deps.submissionsDir, name);
      delivered.delete(dir);
      await deps.rm(dir);
    }
  }

  return {
    anonymize,
    leakReport: (): string | null => report,
    reveal,
    discard,
    openIssue,
    cleanup,
  };
}
