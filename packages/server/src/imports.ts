import { MosaixError } from '@mosaix/core';
import type { ParsedWorkbook } from '@mosaix/core/import';

const LIFETIME_MS = 30 * 60 * 1000;
const MAX_PER_BOOK = 3;

interface Entry { fileName: string; data: Uint8Array; workbook: ParsedWorkbook; createdAt: number }

/** Hält pro Buch die geprüften Excel-Uploads zwischen Hochladen, Vorschau und Übernahme. */
export class ImportSessions {
  private readonly books = new Map<string, Map<string, Entry>>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Legt eine Sitzung an; ist das Limit je Buch erreicht, fliegt die älteste. */
  create(bookId: string, fileName: string, data: Uint8Array, workbook: ParsedWorkbook): string {
    const entries = this.books.get(bookId) ?? new Map<string, Entry>();
    this.books.set(bookId, entries);
    while (entries.size >= MAX_PER_BOOK) entries.delete(entries.keys().next().value!);
    const importId = crypto.randomUUID();
    entries.set(importId, { fileName, data, workbook, createdAt: this.now() });
    return importId;
  }

  get(bookId: string, importId: string): { fileName: string; data: Uint8Array; workbook: ParsedWorkbook } {
    const entries = this.books.get(bookId);
    const entry = entries?.get(importId);
    if (!entry) throw new MosaixError('import_not_found', 'Die Importsitzung wurde nicht gefunden.');
    if (this.now() - entry.createdAt > LIFETIME_MS) {
      entries!.delete(importId);
      throw new MosaixError('import_not_found', 'Die Importsitzung wurde nicht gefunden.');
    }
    return { fileName: entry.fileName, data: entry.data, workbook: entry.workbook };
  }

  dropBook(bookId: string): void {
    this.books.delete(bookId);
  }

  drop(bookId: string, importId: string): void {
    this.books.get(bookId)?.delete(importId);
  }
}
