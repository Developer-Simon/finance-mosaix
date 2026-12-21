import type { Account, BankAccount } from '@mosaix/core';

/** Ein Eintrag im Dialog „Konten“: ein Buchungskonto mit seinen Bankkonten. */
export interface AccountItem {
  /** Paar: genau ein Bankkonto. Gruppe: mehrere. Plain: kein Bankkonto. */
  kind: 'pair' | 'group' | 'plain';
  account: Account;
  /** Bankkonten des Eintrags, nach sortOrder. */
  banks: BankAccount[];
  /** Paar: beide archiviert. Sonst: das Buchungskonto ist archiviert. */
  archived: boolean;
}

/**
 * Ordnet Bankkonten ihren Buchungskonten zu.
 * Einträge: zuerst Paare und Gruppen nach dem kleinsten sortOrder ihrer Bankkonten, danach die übrigen Konten in der Reihenfolge von `accounts`.
 * Bankkonten ohne (vorhandenes) Buchungskonto stehen in `unassigned`, nach sortOrder.
 */
export function groupAccounts(accounts: Account[], banks: BankAccount[]): { items: AccountItem[]; unassigned: BankAccount[] } {
  const byOrder = (a: BankAccount, b: BankAccount) => a.sortOrder - b.sortOrder;
  const known = new Set(accounts.map((account) => account.id));
  const banksByAccount = new Map<number, BankAccount[]>();
  const unassigned: BankAccount[] = [];

  for (const bank of [...banks].sort(byOrder)) {
    if (bank.accountId === null || !known.has(bank.accountId)) {
      unassigned.push(bank);
      continue;
    }
    const list = banksByAccount.get(bank.accountId) ?? [];
    list.push(bank);
    banksByAccount.set(bank.accountId, list);
  }

  const linked: AccountItem[] = [];
  const plain: AccountItem[] = [];
  for (const account of accounts) {
    const own = banksByAccount.get(account.id) ?? [];
    if (own.length === 0) {
      plain.push({ kind: 'plain', account, banks: [], archived: account.archived });
    } else if (own.length === 1) {
      linked.push({ kind: 'pair', account, banks: own, archived: account.archived && own.every((bank) => bank.archived) });
    } else {
      linked.push({ kind: 'group', account, banks: own, archived: account.archived });
    }
  }

  const firstOrder = (item: AccountItem) => Math.min(...item.banks.map((bank) => bank.sortOrder));
  linked.sort((a, b) => firstOrder(a) - firstOrder(b));
  return { items: [...linked, ...plain], unassigned };
}
