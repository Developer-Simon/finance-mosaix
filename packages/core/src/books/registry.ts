import fs from 'node:fs';
import path from 'node:path';
import {
  BookNotFoundError, BookNotOpenError, CorruptIndexError, DuplicateBookError, InvalidBookNameError,
} from '../errors';
import {
  assertValidPassword, isEncryptedFile, openDatabase, setDatabasePassword, type Db,
} from '../db/database';
import { getSchemaVersion, migrate, needsMigration } from '../db/migrations';
import { seedDefaults } from '../ledger/defaults';
import { backupFile } from './backup';
import { slugify } from './slug';

export interface BookInfo { id: string; name: string; encrypted: boolean; open: boolean }
export interface OpenBook { id: string; name: string; db: Db }

interface IndexEntry { id: string; name: string; file: string }

const MAX_NAME_LENGTH = 80;

export class BookRegistry {
  private readonly booksDir: string;
  private readonly backupsDir: string;
  private readonly indexFile: string;
  private readonly entries: IndexEntry[];
  private readonly openBooks = new Map<string, OpenBook>();

  constructor(dataDir: string) {
    this.booksDir = path.join(dataDir, 'books');
    this.backupsDir = path.join(dataDir, 'backups');
    this.indexFile = path.join(this.booksDir, 'books.json');
    this.entries = this.loadIndex();
  }

  list(): BookInfo[] {
    return this.entries
      .filter((e) => fs.existsSync(this.fileOf(e.id)))
      .map((e) => this.describe(e, this.openBooks.has(e.id)));
  }

  create(input: { name: string; password: string | null }): BookInfo {
    const name = input.name.trim();
    if (name.length < 1 || name.length > MAX_NAME_LENGTH) throw new InvalidBookNameError();
    const lower = name.toLowerCase();
    if (this.entries.some((e) => e.name.toLowerCase() === lower)) throw new DuplicateBookError();
    if (input.password !== null) assertValidPassword(input.password);

    const id = this.uniqueId(slugify(name));
    const file = this.fileOf(id);
    fs.mkdirSync(this.booksDir, { recursive: true });
    const db = openDatabase(file, input.password);
    try {
      migrate(db);
      seedDefaults(db);
      db.prepare("INSERT INTO meta (key, value) VALUES ('book_name', ?)").run(name);
    } catch (err) {
      db.close();
      fs.rmSync(file, { force: true });
      throw err;
    }
    this.openBooks.set(id, { id, name, db });
    this.writeIndex([...this.entries, { id, name, file: `${id}.mosaix` }]);
    return { id, name, encrypted: input.password !== null, open: true };
  }

  open(id: string, password: string | null): BookInfo {
    if (this.openBooks.has(id)) return this.describe(this.entryOf(id), true);

    const entry = this.entryOf(id);
    const file = this.fileOf(id);
    if (!fs.existsSync(file)) throw new BookNotFoundError();

    let db = openDatabase(file, password);
    if (needsMigration(db) && getSchemaVersion(db) > 0) {
      db.close();
      backupFile(file, this.backupDirOf(id));
      db = openDatabase(file, password);
    }
    try {
      migrate(db);
    } catch (err) {
      db.close();
      throw err;
    }
    this.openBooks.set(id, { id, name: entry.name, db });
    return this.describe(entry, true);
  }

  get(id: string): OpenBook {
    const book = this.openBooks.get(id);
    if (!book) throw new BookNotOpenError();
    return book;
  }

  close(id: string): void {
    const book = this.openBooks.get(id);
    if (!book) return;
    book.db.close();
    this.openBooks.delete(id);
  }

  closeAll(): void {
    for (const id of [...this.openBooks.keys()]) this.close(id);
  }

  setPassword(id: string, password: string | null): void {
    const book = this.get(id);
    if (password !== null) assertValidPassword(password);
    this.backup(id);
    setDatabasePassword(book.db, password);
  }

  backup(id: string): string {
    this.get(id);
    return backupFile(this.fileOf(id), this.backupDirOf(id));
  }

  private loadIndex(): IndexEntry[] {
    if (!fs.existsSync(this.indexFile)) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
    } catch {
      throw new CorruptIndexError();
    }
    const books = (parsed as { books?: unknown } | null)?.books;
    if (!Array.isArray(books)) throw new CorruptIndexError();
    return books as IndexEntry[];
  }

  private writeIndex(entries: IndexEntry[]): void {
    fs.mkdirSync(this.booksDir, { recursive: true });
    const tmp = `${this.indexFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, books: entries }, null, 2));
    fs.renameSync(tmp, this.indexFile);
    this.entries.splice(0, this.entries.length, ...entries);
  }

  private uniqueId(base: string): string {
    const taken = (id: string) =>
      this.entries.some((e) => e.id === id) || fs.existsSync(this.fileOf(id));
    let id = base;
    for (let n = 2; taken(id); n++) id = `${base}-${n}`;
    return id;
  }

  private entryOf(id: string): IndexEntry {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) throw new BookNotFoundError();
    return entry;
  }

  private describe(entry: IndexEntry, open: boolean): BookInfo {
    return {
      id: entry.id,
      name: entry.name,
      encrypted: isEncryptedFile(this.fileOf(entry.id)),
      open,
    };
  }

  private fileOf(id: string): string {
    return path.join(this.booksDir, `${id}.mosaix`);
  }

  private backupDirOf(id: string): string {
    return path.join(this.backupsDir, id);
  }
}
