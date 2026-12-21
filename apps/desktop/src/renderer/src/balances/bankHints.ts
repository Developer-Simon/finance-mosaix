import type { BankAccount } from '@mosaix/core';

/** Ein Bankkonto, bei dem IBAN oder Institut noch fehlen; vor allem Konten, die der Excel-Import angelegt hat. */
export function needsDetails(account: BankAccount): boolean {
  return !account.archived && (!account.iban || !account.institution);
}

const key = (bookId: string) => `mosaix.bankHintSeen.${bookId}`;

/** Ids der Bankkonten, deren Hinweis schon gesehen wurde (Bearbeiten geöffnet). Gilt je Buch. */
export function readSeen(bookId: string): Set<number> {
  try {
    const raw = globalThis.localStorage?.getItem(key(bookId));
    return new Set(raw ? (JSON.parse(raw) as number[]) : []);
  } catch {
    return new Set();
  }
}

export function markSeen(bookId: string, id: number): void {
  try {
    const seen = readSeen(bookId);
    seen.add(id);
    globalThis.localStorage?.setItem(key(bookId), JSON.stringify([...seen]));
  } catch {
    // Nicht gespeichert: der Hinweis erscheint beim nächsten Start wieder.
  }
}

/** Bankkonten mit offenem Hinweis. */
export function pendingHints(accounts: BankAccount[], bookId: string): BankAccount[] {
  const seen = readSeen(bookId);
  return accounts.filter((a) => needsDetails(a) && !seen.has(a.id));
}
