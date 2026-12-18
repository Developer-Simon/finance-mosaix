import { LedgerHistory, type BookRegistry } from '@mosaix/core';

/** Hält pro offenem Buch die Undo-/Redo-Historie. */
export class BookSessions {
  private readonly histories = new Map<string, LedgerHistory>();

  constructor(private readonly registry: BookRegistry) {}

  /** Legt die Historie bei Bedarf an; wirft BookNotOpenError, wenn das Buch zu ist. */
  history(bookId: string): LedgerHistory {
    const existing = this.histories.get(bookId);
    if (existing) return existing;
    const created = new LedgerHistory(this.registry.get(bookId).db);
    this.histories.set(bookId, created);
    return created;
  }

  drop(bookId: string): void {
    this.histories.delete(bookId);
  }
}
