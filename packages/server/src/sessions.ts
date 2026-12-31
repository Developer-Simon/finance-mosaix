import { LedgerHistory, type BookRegistry } from '@mosaix/core';
import type { ParsedWorkbook } from '@mosaix/core/import';
import type { DocumentFile } from '@mosaix/core/documents';
import type { ConfirmationFile, StatementFile } from '@mosaix/core/statements';
import { EXCEL_SESSION, ImportSessions } from './imports';

/** Excel-Import: Blatt und Arbeitsmappe, wie beim Hochladen geprüft. */
export interface ExcelImport { fileName: string; data: Uint8Array; workbook: ParsedWorkbook }
/** Kontoauszug-Import: die angenommenen PDFs in Reihenfolge des Hochladens. */
export interface StatementImport {
  files: StatementFile[];
  /** Auszüge mit Summenfehler, nach sha256; der Nutzer korrigiert die Salden und nimmt sie an. */
  drafts: Map<string, StatementFile>;
  /** Einlagebestätigungen ohne Dateiinhalt, nach sha256 je Datei; zählen mit den Auszügen zum Limit. */
  confirmations: ConfirmationFile[];
  /** Broker-Belege: nur das gelesene Ergebnis, nie die PDF; zählen mit den Auszügen zum Limit. */
  documents: DocumentFile[];
}

const STATEMENT_SESSION = { lifetimeMs: 8 * 60 * 60 * 1000, maxPerBook: 1, sliding: true };

/** Hält pro offenem Buch die Undo-/Redo-Historie. */
export class BookSessions {
  private readonly histories = new Map<string, LedgerHistory>();
  /** Excel-Importe; werden mit dem Buch verworfen. */
  readonly imports: ImportSessions<ExcelImport>;
  /** Kontoauszug-Importe; eine Sitzung je Buch, werden mit dem Buch verworfen. */
  readonly statements: ImportSessions<StatementImport>;

  /** onDrop läuft nur beim Schließen des Buches oder Passwortwechsel (closeBook), nicht bei jedem drop. */
  constructor(
    private readonly registry: BookRegistry,
    now: () => number = Date.now,
    private readonly onDrop?: (bookId: string) => void,
  ) {
    this.imports = new ImportSessions<ExcelImport>(now, EXCEL_SESSION);
    this.statements = new ImportSessions<StatementImport>(now, STATEMENT_SESSION);
  }

  /** Legt die Historie bei Bedarf an; wirft BookNotOpenError, wenn das Buch zu ist. */
  history(bookId: string): LedgerHistory {
    const existing = this.histories.get(bookId);
    if (existing) return existing;
    const created = new LedgerHistory(this.registry.get(bookId).db);
    this.histories.set(bookId, created);
    return created;
  }

  /** Verwirft die Historie und Importe eines Buches, etwa nach dem Löschen eines Kontos. */
  drop(bookId: string): void {
    this.histories.delete(bookId);
    this.imports.dropBook(bookId);
    this.statements.dropBook(bookId);
  }

  /** Schließt das Buch: wie drop, dazu onDrop (der Assistent beendet die Sitzung). */
  closeBook(bookId: string): void {
    this.drop(bookId);
    this.onDrop?.(bookId);
  }
}
