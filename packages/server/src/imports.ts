import { MosaixError } from '@mosaix/core';

export interface SessionOptions {
  /** Lebensdauer ab Anlegen bzw. ab letztem Zugriff (bei sliding). */
  lifetimeMs: number;
  /** Höchstzahl offener Sitzungen je Buch; die älteste fliegt. */
  maxPerBook: number;
  /** true: jeder Zugriff verlängert die Sitzung. */
  sliding: boolean;
}

export const EXCEL_SESSION: SessionOptions = { lifetimeMs: 8 * 60 * 60 * 1000, maxPerBook: 3, sliding: true };

interface Entry<T> { value: T; touchedAt: number }

/** Hält pro Buch die Zwischenstände eines Imports (Excel oder Kontoauszüge) zwischen Hochladen, Vorschau und Übernahme. */
export class ImportSessions<T> {
  private readonly books = new Map<string, Map<string, Entry<T>>>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly options: SessionOptions = EXCEL_SESSION,
  ) {}

  /** Legt eine Sitzung an; ist das Limit je Buch erreicht, fliegt die älteste. */
  create(bookId: string, value: T): string {
    const entries = this.books.get(bookId) ?? new Map<string, Entry<T>>();
    this.books.set(bookId, entries);
    while (entries.size >= this.options.maxPerBook) entries.delete(entries.keys().next().value!);
    const importId = crypto.randomUUID();
    entries.set(importId, { value, touchedAt: this.now() });
    return importId;
  }

  get(bookId: string, importId: string): T {
    const entries = this.books.get(bookId);
    const entry = entries?.get(importId);
    if (!entry) throw new MosaixError('import_not_found', 'Die Importsitzung wurde nicht gefunden.');
    const now = this.now();
    if (now - entry.touchedAt > this.options.lifetimeMs) {
      entries!.delete(importId);
      throw new MosaixError('import_not_found', 'Die Importsitzung wurde nicht gefunden.');
    }
    if (this.options.sliding) entry.touchedAt = now;
    return entry.value;
  }

  dropBook(bookId: string): void {
    this.books.delete(bookId);
  }

  drop(bookId: string, importId: string): void {
    this.books.get(bookId)?.delete(importId);
  }
}
