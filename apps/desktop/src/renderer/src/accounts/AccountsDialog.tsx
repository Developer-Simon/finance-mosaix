import { Fragment, useCallback, useEffect, useState } from 'react';
import type { Account, BankAccount, BankAccountInput, NewAccountInput } from '@mosaix/core';
import type { BalancesApi, BankAccountPatch } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { t, useLocale } from '../i18n';
import { DialogHead } from '../balances/DialogHead';
import { dialogErrorText } from '../balances/errorText';
import { markSeen, pendingHints } from '../balances/bankHints';
import { parseRateMilli } from '../deposits/format';
import { MergeDialog } from '../balances/MergeDialog';
import { Icon } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { type AccountItem, groupAccounts } from './groupAccounts';
import { AccountEntry } from './AccountEntry';
import { BankEntry, type BankEntryProps } from './BankEntry';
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
  if (code === 'invalid_rate') return t('accounts.dlg.error.invalid_rate');
  return dialogErrorText(err);
}

/** Vertauscht zwei Einträge; ohne gültige Positionen bleibt die Liste unverändert. */
function swap<T>(list: T[], i: number, j: number): T[] {
  const copy = [...list];
  const a = copy[i];
  const b = copy[j];
  if (a === undefined || b === undefined) return list;
  copy[i] = b;
  copy[j] = a;
  return copy;
}

/**
 * Beschriftung eines Bankkontos im Menü „Zusammenlegen mit …“: Paar = Kontoname,
 * Gruppe = Bankname · Kontoname, sonst der Bankname.
 */
function mergeLabel(bank: BankAccount, items: AccountItem[]): string {
  const item = items.find((entry) => entry.banks.some((own) => own.id === bank.id));
  if (item?.kind === 'pair') return item.account.name;
  if (item?.kind === 'group') return `${bank.name} · ${item.account.name}`;
  return bank.name;
}

/** Dialog „Konten“: Buchungskonten mit ihren Bankkonten benennen, bearbeiten, archivieren, löschen und anlegen. */
export function AccountsDialog({ bookId, ledger, balances, onClose, onChanged }: AccountsDialogProps) {
  useLocale();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [, setSeenTick] = useState(0);
  const [merge, setMerge] = useState<{ source: BankAccount; target: BankAccount } | null>(null);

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

  /** Schreibt die vollständige Reihenfolge: Bankkonten aller Einträge, danach die ohne Zuordnung. */
  /** Zinssatz eines Tagesgeldkontos. Leer löscht ihn; ungültiger Text wird nicht gesendet. */
  const rate = (bankId: number, text: string) => run(async () => {
    const clean = text.trim();
    const rateMilli = clean === '' ? null : parseRateMilli(clean);
    if (rateMilli === null && clean !== '') throw { code: 'invalid_rate' };
    return balances.updateBankAccount(bankId, { rateMilli });
  });

  const sendOrder = (entries: AccountItem[], loose: BankAccount[]) => run(() => balances.orderBankAccounts([
    ...entries.flatMap((entry) => entry.banks.map((bank) => bank.id)),
    ...loose.map((bank) => bank.id),
  ]));

  const { items, unassigned } = groupAccounts(accounts, banks);
  const linkedCount = items.filter((item) => item.kind !== 'plain').length;
  const activeAccounts = accounts.filter((account) => !account.archived);
  // Ein Hinweis-Punkt gilt, bis das Bearbeiten des Bankkontos geöffnet wurde.
  const hinted = new Set(pendingHints(banks, bookId).map((bank) => bank.id));
  const mergeTargetsOf = (bank: BankAccount) => banks
    .filter((other) => other.id !== bank.id && !(other.iban !== null && bank.iban !== null))
    .map((other) => ({ bank: other, label: mergeLabel(other, items) }));

  const moveEntry = (index: number, direction: -1 | 1) => void sendOrder(swap(items, index, index + direction), unassigned);
  const moveInGroup = (item: AccountItem, index: number, direction: -1 | 1) => {
    const banksOfItem = swap(item.banks, index, index + direction);
    void sendOrder(items.map((entry) => (entry === item ? { ...entry, banks: banksOfItem } : entry)), unassigned);
  };
  const moveUnassigned = (index: number, direction: -1 | 1) => void sendOrder(items, swap(unassigned, index, index + direction));

  // Laufende Nummer für die Einblend-Verzögerung über alle Zeilen hinweg.
  let row = 0;
  const bankEntry = (bank: BankAccount, options: Pick<BankEntryProps, 'unassigned' | 'accounts' | 'first' | 'last' | 'onMove'>) => (
    <BankEntry
      key={bank.id}
      bank={bank}
      index={row++}
      hint={hinted.has(bank.id)}
      mergeTargets={mergeTargetsOf(bank)}
      onMerge={(target) => setMerge({ source: bank, target })}
      onSeen={() => {
        markSeen(bookId, bank.id);
        setSeenTick((n) => n + 1);
        onChanged();
      }}
      onPatch={(patch) => run(() => balances.updateBankAccount(bank.id, patch))}
      onRate={rate}
      onCreateAccount={() => run(() => ledger.createAccount({ name: bank.name, bankAccountId: bank.id }), bank.name)}
      onDelete={() => void run(() => balances.deleteBankAccount(bank.id))}
      {...options}
    />
  );

  return (
    <Modal open onClose={onClose} label={t('accounts.title')} className="balances-dialog balances-accounts">
      <DialogHead icon="wallet" title={t('accounts.title')} subtitle={t('accounts.dlg.subtitle')} />
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}

      <ul className="balances-account-list">
        {items.map((item, index) => (
          <Fragment key={item.account.id}>
            <AccountEntry
              item={item}
              index={row++}
              hint={item.kind === 'pair' && item.banks.some((bank) => hinted.has(bank.id))}
              first={index === 0}
              last={index === linkedCount - 1}
              onMove={item.kind === 'plain' ? undefined : (direction) => moveEntry(index, direction)}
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
              onRate={rate}
              onAddBank={(input: BankAccountInput) => run(() => balances.createBankAccount({ ...input, accountId: item.account.id }), input.name)}
              onMerge={(targetId: number) => run(() => ledger.mergeAccount(item.account.id, targetId))}
            />
            {item.kind === 'group' && item.banks.map((bank, bankIndex) => bankEntry(bank, {
              unassigned: false,
              accounts: [],
              first: bankIndex === 0,
              last: bankIndex === item.banks.length - 1,
              onMove: (direction) => moveInGroup(item, bankIndex, direction),
            }))}
          </Fragment>
        ))}
      </ul>

      {unassigned.length > 0 && (
        <>
          <h3>{t('balances.unassigned')}</h3>
          <ul className="balances-account-list">
            {unassigned.map((bank, bankIndex) => bankEntry(bank, {
              unassigned: true,
              accounts: activeAccounts,
              first: bankIndex === 0,
              last: bankIndex === unassigned.length - 1,
              onMove: (direction) => moveUnassigned(bankIndex, direction),
            }))}
          </ul>
        </>
      )}

      <NewAccountForm onCreate={(input: NewAccountInput) => run(() => ledger.createAccount(input), input.name)} />

      <div className="actions">
        <button type="button" className="btn primary" onClick={onClose}>{t('accounts.done')}</button>
      </div>

      {merge !== null && (
        <MergeDialog
          api={balances}
          source={merge.source}
          target={merge.target}
          onClose={() => setMerge(null)}
          onMerged={() => {
            setMerge(null);
            // Lädt die Liste neu und meldet die Änderung dem Bereich.
            void run(async () => undefined);
          }}
        />
      )}
    </Modal>
  );
}
