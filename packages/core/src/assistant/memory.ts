import type { Db } from '../db/database';

/** Eine Notiz des Gedächtnisses: ein Satz, den der Nutzer dauerhaft gemerkt haben will. created: JJJJ-MM-TT. */
export interface MemoryNote { id: number; text: string; created: string }

export const MEMORY_LIMIT = 50;
export const MEMORY_TEXT_LIMIT = 200;

const MEMORY_KEY = 'assistant.memory';
// Höchste je vergebene Id, damit eine gelöschte Id nie wieder ausgegeben wird.
const LAST_ID_KEY = 'assistant.memory.lastId';
// Steuerzeichen und die Unicode-Zeilentrenner.
const CONTROL = /[\p{Cc}\u2028\u2029]+/gu;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isNote = (value: unknown): value is MemoryNote => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { id, text, created } = value as Record<string, unknown>;
  return Number.isInteger(id) && (id as number) > 0 && typeof text === 'string' && typeof created === 'string' && DAY.test(created);
};

function writeMemory(db: Db, notes: MemoryNote[]): void {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(MEMORY_KEY, JSON.stringify(notes));
}

/** Höchste bisher vergebene Id. Kaputter Inhalt gilt als 0. */
function readLastId(db: Db): number {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(LAST_ID_KEY) as { value: string } | undefined;
  const value = row === undefined ? NaN : Number(row.value);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** Alle Notizen in der Reihenfolge des Speicherns. Kaputter Inhalt gilt als leer. */
export function readMemory(db: Db): MemoryNote[] {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(MEMORY_KEY) as { value: string } | undefined;
  if (!row) return [];
  try {
    const parsed: unknown = JSON.parse(row.value);
    return Array.isArray(parsed) && parsed.every(isNote) ? parsed : [];
  } catch {
    return [];
  }
}

/** Speichert eine Notiz. Der Text wird zu einer Zeile ohne Steuerzeichen. full: Obergrenze erreicht. invalid: leer oder zu lang. */
export function addMemory(db: Db, text: string, today: Date = new Date()): MemoryNote | 'full' | 'invalid' {
  const line = text.replace(CONTROL, ' ').trim();
  if (line === '' || [...line].length > MEMORY_TEXT_LIMIT) return 'invalid';
  const notes = readMemory(db);
  if (notes.length >= MEMORY_LIMIT) return 'full';
  const id = Math.max(readLastId(db), ...notes.map((n) => n.id)) + 1;
  const note: MemoryNote = { id, text: line, created: today.toISOString().slice(0, 10) };
  writeMemory(db, [...notes, note]);
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(LAST_ID_KEY, String(id));
  return note;
}

/** Entfernt eine Notiz. false, wenn es sie nicht gibt. */
export function removeMemory(db: Db, id: number): boolean {
  const notes = readMemory(db);
  const rest = notes.filter((note) => note.id !== id);
  if (rest.length === notes.length) return false;
  writeMemory(db, rest);
  return true;
}
