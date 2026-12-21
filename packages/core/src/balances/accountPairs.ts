import type { Db } from '../db/database';
import { AccountInUseError, InvalidTransactionError, NotFoundError } from '../errors';
import {
  createAccount, deleteAccount, normalizeName, updateAccount,
} from '../ledger/accounts';
import type { Account } from '../ledger/types';
import {
  createBankAccount, deleteBankAccount, getBankAccount, listBankAccounts, updateBankAccount,
} from './bankAccounts';
import type { BankAccount, BankAccountKind } from './bankAccounts';

/**
 * Ein Buchungskonto und sein einziges Bankkonto gelten als ein Konto (Paar). Diese Funktionen halten beide Seiten
 * zusammen. Jede läuft in einer Transaktion, damit eine Fehlerstelle nichts halb ändert.
 */

export interface NewAccountInput {
  name: string;
  /** Legt ein Bankkonto mit demselben Namen an. */
  bank?: { iban?: string | null; institution?: string | null; kind?: BankAccountKind };
  /** Ordnet ein vorhandenes, nicht zugeordnetes Bankkonto zu; sein Name bleibt. */
  bankAccountId?: number;
}

/** Alle Bankkonten eines Buchungskontos, auch archivierte. */
function assignedBankAccounts(db: Db, accountId: number): BankAccount[] {
  return listBankAccounts(db).filter((bank) => bank.accountId === accountId);
}

export function createCombinedAccount(db: Db, input: NewAccountInput): Account {
  if (input.bank !== undefined && input.bankAccountId !== undefined) {
    throw new InvalidTransactionError('A new bank account and an existing one cannot be given together.');
  }
  const name = normalizeName(input.name);
  return db.transaction((): Account => {
    if (input.bankAccountId !== undefined) {
      const existing = getBankAccount(db, input.bankAccountId);
      if (existing.accountId !== null) throw new InvalidTransactionError('The bank account already belongs to an account.');
      const account = createAccount(db, name);
      updateBankAccount(db, existing.id, { accountId: account.id });
      return account;
    }
    const account = createAccount(db, name);
    if (input.bank !== undefined) {
      createBankAccount(db, {
        name,
        iban: input.bank.iban,
        institution: input.bank.institution,
        kind: input.bank.kind,
        accountId: account.id,
      });
    }
    return account;
  })();
}

export function updateCombinedAccount(
  db: Db,
  id: number,
  patch: { name?: string; archived?: boolean },
): Account {
  const banks = assignedBankAccounts(db, id);
  const pair = banks.length === 1;
  const group = banks.length >= 2;
  return db.transaction((): Account => {
    const account = updateAccount(db, id, { name: patch.name, archived: patch.archived });
    for (const bank of banks) {
      const bankPatch: { name?: string; archived?: boolean } = {};
      // Umbenennen und Archivieren wirken auf das Paar. Bei mehreren Bankkonten gilt nur das Archivieren,
      // Wiederherstellen lässt die Bankkonten unberührt.
      if (pair && patch.name !== undefined) bankPatch.name = patch.name;
      if (patch.archived !== undefined && (pair || (group && patch.archived))) bankPatch.archived = patch.archived;
      if (Object.keys(bankPatch).length > 0) updateBankAccount(db, bank.id, bankPatch);
    }
    return account;
  })();
}

/** Löscht ein Konto ohne Bankkonto oder ein Paar. Erst das Bankkonto, dann das Konto. Mehrere Bankkonten bleiben. */
export function deleteCombinedAccount(db: Db, id: number): void {
  const banks = assignedBankAccounts(db, id);
  if (banks.length > 1) throw new AccountInUseError('The account has several bank accounts.');
  db.transaction(() => {
    for (const bank of banks) deleteBankAccount(db, bank.id);
    deleteAccount(db, id);
  })();
}

/** Setzt die Reihenfolge aller Bankkonten: ids enthält jedes Bankkonto genau einmal, sort_order wird 1..n. */
export function orderBankAccounts(db: Db, ids: number[]): BankAccount[] {
  const all = listBankAccounts(db);
  const known = new Set(all.map((bank) => bank.id));
  const unique = new Set(ids);
  if (ids.length !== all.length || unique.size !== ids.length || ids.some((id) => !known.has(id))) {
    throw new NotFoundError('The bank accounts do not match the list.');
  }
  db.transaction(() => {
    ids.forEach((id, index) => {
      db.prepare('UPDATE bank_accounts SET sort_order = ? WHERE id = ?').run(index + 1, id);
    });
  })();
  return listBankAccounts(db);
}
