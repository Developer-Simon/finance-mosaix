import { type CSSProperties, type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import type { Account } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import { ApiError } from '../api/client';
import { t, useLocale } from '../i18n';
import { DialogHead } from '../balances/DialogHead';
import { dialogErrorText } from '../balances/errorText';
import { Icon } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';

export interface AccountsDialogProps {
  api: LedgerApi;
  onClose(): void;
  /** Nach jeder Änderung: Buchungen und Auswahllisten des Bereichs neu laden. */
  onChanged(): void;
}

/** Auswahlwert „noch kein Zielkonto“; Konto-Ids sind immer positiv. */
const NO_TARGET = 0;

function failText(err: unknown): string {
  if (err instanceof ApiError && err.code === 'account_in_use') return t('accounts.inUse');
  return dialogErrorText(err);
}

/** Dialog „Konten verwalten“: Buchungskonten anlegen, umbenennen, zusammenführen, archivieren und löschen. */
export function AccountsDialog({ api, onClose, onChanged }: AccountsDialogProps) {
  useLocale();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setAccounts(await api.accounts());
  }, [api]);

  useEffect(() => {
    reload().catch((err: unknown) => setError(failText(err)));
  }, [reload]);

  /** Führt eine Änderung aus, lädt die Liste neu und meldet sie dem Bereich. Fehler stehen oben im Dialog. */
  const run = async (step: () => Promise<unknown>) => {
    setError(null);
    try {
      await step();
      await reload();
      onChanged();
    } catch (err) {
      setError(failText(err));
    }
  };

  return (
    <Modal open onClose={onClose} label={t('accounts.title')} className="balances-dialog balances-accounts">
      <DialogHead icon="wallet" title={t('accounts.title')} subtitle={t('accounts.subtitle')} />
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}

      <ul className="balances-account-list">
        {accounts.map((account, index) => (
          <AccountRow
            key={account.id}
            account={account}
            index={index}
            others={accounts.filter((other) => other.id !== account.id)}
            onRename={(name) => void run(() => api.updateAccount(account.id, { name }))}
            onArchive={() => void run(() => api.updateAccount(account.id, { archived: !account.archived }))}
            onDelete={() => void run(() => api.deleteAccount(account.id))}
            onMerge={(targetId) => run(() => api.mergeAccount(account.id, targetId))}
          />
        ))}
      </ul>

      <NewAccountForm onCreate={(name) => run(() => api.createAccount({ name }))} />

      <div className="actions">
        <button type="button" className="btn primary" onClick={onClose}>{t('accounts.done')}</button>
      </div>
    </Modal>
  );
}

function AccountRow({ account, index, others, onRename, onArchive, onDelete, onMerge }: {
  account: Account;
  index: number;
  others: Account[];
  onRename(name: string): void;
  onArchive(): void;
  onDelete(): void;
  onMerge(targetId: number): Promise<void>;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState(NO_TARGET);
  const choices: MenuChoice<number>[] = [
    { value: NO_TARGET, label: t('accounts.mergeNone'), icon: 'wallet' },
    ...others.map((other) => ({ value: other.id, label: other.name, icon: 'wallet' as const })),
  ];
  const save = (value: string) => {
    const clean = value.trim();
    if (clean !== '' && clean !== account.name) onRename(clean);
  };

  return (
    <li
      className={`balances-account${account.archived ? ' archived' : ''}`}
      aria-label={account.name}
      style={{ '--i': index } as CSSProperties}
    >
      <div className="acct-main">
        <span className="acct-kind" aria-hidden="true"><Icon name="wallet" /></span>
        <div className="acct-title">
          <strong>{account.name}{account.archived && <em>{t('accounts.archived')}</em>}</strong>
        </div>
        <div className="acct-tools">
          <button type="button" className="btn icon-only" aria-expanded={editing} aria-label={t('accounts.edit')} title={t('accounts.edit')} onClick={() => setEditing(!editing)}><Icon name="edit" /></button>
          <button
            type="button"
            className="btn icon-only"
            aria-label={account.archived ? t('accounts.restore') : t('accounts.archive')}
            title={account.archived ? t('accounts.restore') : t('accounts.archive')}
            onClick={onArchive}
          ><Icon name="archive" /></button>
          {account.archived && (
            <button type="button" className="btn icon-only danger" aria-label={t('cats.delete')} title={t('cats.delete')} onClick={onDelete}><Icon name="trash" /></button>
          )}
        </div>
      </div>
      <div className={`acct-edit${editing ? ' open' : ''}`} {...(editing ? {} : ({ inert: '' } as object))}>
        <div className="acct-edit-inner">
          <div className="balances-account-fields">
            <div className="field">
              <label htmlFor={`${id}-name`}>{t('accounts.name')}</label>
              <input
                id={`${id}-name`}
                defaultValue={account.name}
                onBlur={(e) => save(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </div>
            <div className="field merge-field">
              <SelectMenu
                label={t('accounts.mergeInto')}
                className="stacked fill"
                value={target}
                choices={choices}
                onChange={(value) => setTarget(Number(value))}
              />
              <button
                type="button"
                className="btn with-icon"
                disabled={target === NO_TARGET}
                onClick={() => void onMerge(target).then(() => setTarget(NO_TARGET))}
              ><Icon name="merge" />{t('accounts.mergeDo')}</button>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

function NewAccountForm({ onCreate }: { onCreate(name: string): Promise<void> }) {
  const id = useId();
  const [name, setName] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() === '') return;
    await onCreate(name.trim());
    setName('');
  };
  return (
    <form className="balances-new" aria-label={t('accounts.addTitle')} onSubmit={(e) => void submit(e)}>
      <h3><Icon name="plus" />{t('accounts.addTitle')}</h3>
      <div className="new-inline">
        <div className="field">
          <label htmlFor={`${id}-name`}>{t('accounts.name')}</label>
          <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <button type="submit" className="btn primary" disabled={name.trim() === ''}>{t('accounts.create')}</button>
      </div>
    </form>
  );
}
