import { useCallback, useEffect, useState } from 'react';
import type { Account, BankAccount, BankAccountInput, NewAccountInput } from '@mosaix/core';
import type { BalancesApi, BankAccountPatch } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { t, useLocale } from '../i18n';
import { DialogHead } from '../balances/DialogHead';
import { dialogErrorText } from '../balances/errorText';
import { markSeen, pendingHints } from '../balances/bankHints';
import { Icon } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { groupAccounts } from './groupAccounts';
import { AccountEntry } from './AccountEntry';
import { NewAccountForm } from './NewAccountForm';

export interface AccountsDialogProps {
  bookId: string;
  ledger: LedgerApi;
  balances: BalancesApi;
  onClose(): void;
  /** Nach jeder Änderung: Buchungen und Auswahllisten des Bereichs neu laden. */
  onChanged(): void;
}

/** Fehlertext des Dialogs „Konten“; `name` ist der angefragte Name bei Umbenennung oder Anlegen. */
export function accountErrorText(err: unknown, name = ''): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'duplicate_name') return t('accounts.dlg.error.duplicate_name', { name });
  if (code === 'account_in_use') return t('accounts.dlg.error.account_in_use');
  if (code === 'bank_account_in_use') return t('accounts.dlg.error.bank_account_in_use');
  return dialogErrorText(err);
}

/** Dialog „Konten“: Buchungskonten mit ihren Bankkonten benennen, bearbeiten, archivieren, löschen und anlegen. */
export function AccountsDialog({ bookId, ledger, balances, onClose, onChanged }: AccountsDialogProps) {
  useLocale();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [, setSeenTick] = useState(0);

  const reload = useCallback(async () => {
    const [nextAccounts, nextBanks] = await Promise.all([ledger.accounts(), balances.bankAccounts()]);
    setAccounts(nextAccounts);
    setBanks(nextBanks);
  }, [balances, ledger]);

  useEffect(() => {
    reload().catch((err: unknown) => setError(accountErrorText(err)));
  }, [reload]);

  /**
   * Führt eine Änderung aus, lädt neu und meldet sie dem Bereich. Fehler stehen oben im Dialog.
   * Liefert false, damit ein Textfeld seinen gespeicherten Wert zurückbekommt.
   */
  const run = async (step: () => Promise<unknown>, name?: string): Promise<boolean> => {
    setError(null);
    try {
      await step();
      await reload();
      onChanged();
      return true;
    } catch (err) {
      setError(accountErrorText(err, name));
      return false;
    }
  };

  const { items } = groupAccounts(accounts, banks);
  // Ein Hinweis-Punkt gilt, bis das Bearbeiten des Bankkontos geöffnet wurde.
  const hinted = new Set(pendingHints(banks, bookId).map((bank) => bank.id));

  return (
    <Modal open onClose={onClose} label={t('accounts.title')} className="balances-dialog balances-accounts">
      <DialogHead icon="wallet" title={t('accounts.title')} subtitle={t('accounts.dlg.subtitle')} />
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}

      <ul className="balances-account-list">
        {items.map((item, index) => (
          <AccountEntry
            key={item.account.id}
            item={item}
            index={index}
            hint={item.kind === 'pair' && item.banks.some((bank) => hinted.has(bank.id))}
            others={accounts.filter((other) => other.id !== item.account.id)}
            onSeen={(bankId) => {
              markSeen(bookId, bankId);
              setSeenTick((n) => n + 1);
              onChanged();
            }}
            onRename={(name) => run(() => ledger.updateAccount(item.account.id, { name }), name)}
            onArchive={() => void run(() => ledger.updateAccount(item.account.id, { archived: !item.archived }))}
            onDelete={() => void run(() => ledger.deleteAccount(item.account.id))}
            onBankPatch={(bank: BankAccount, patch: BankAccountPatch) => run(() => balances.updateBankAccount(bank.id, patch))}
            onAddBank={(input: BankAccountInput) => run(() => balances.createBankAccount({ ...input, accountId: item.account.id }), input.name)}
            onMerge={(targetId: number) => run(() => ledger.mergeAccount(item.account.id, targetId))}
          />
        ))}
      </ul>

      <NewAccountForm onCreate={(input: NewAccountInput) => run(() => ledger.createAccount(input), input.name)} />

      <div className="actions">
        <button type="button" className="btn primary" onClick={onClose}>{t('accounts.done')}</button>
      </div>
    </Modal>
  );
}
