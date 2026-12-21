import { type FormEvent, useEffect, useId, useState } from 'react';
import type { Account, BankAccount, BankAccountKind } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { t, useLocale } from '../i18n';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { dialogErrorText } from './errorText';

export interface BankAccountsDialogProps {
  api: BalancesApi;
  ledger: LedgerApi;
  onClose(): void;
  onChanged(): void;
}

/** Auswahlwert für „Kein Buchungskonto“, also accountId null. Konto-Ids sind immer positiv. */
const NO_LEDGER_ACCOUNT = 0;

/** Auswahl der Art; als Funktion, damit die Beschriftung der aktiven Sprache folgt. */
function kindChoices(): MenuChoice<BankAccountKind>[] {
  return [
    { value: 'giro', label: t('balances.kind.giro') },
    { value: 'savings', label: t('balances.kind.savings') },
    { value: 'broker_cash', label: t('balances.kind.broker_cash') },
  ];
}

/** Dialog „Bankkonten verwalten“: anlegen, bearbeiten, umsortieren, archivieren und löschen. */
export function BankAccountsDialog({ api, ledger, onClose, onChanged }: BankAccountsDialogProps) {
  useLocale();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api.bankAccounts()
      .then((list) => {
        if (alive) setAccounts(list);
      })
      .catch((err: unknown) => {
        if (alive) setError(dialogErrorText(err));
      });
    ledger.accounts()
      .then((list) => {
        if (alive) setLedgerAccounts(list);
      })
      .catch(() => {
        // Ohne Buchungskonten bleibt die Auswahl bei „Kein Buchungskonto“.
      });
    return () => {
      alive = false;
    };
  }, [api, ledger]);

  const reload = async () => {
    setAccounts(await api.bankAccounts());
  };

  /** Führt eine Änderung aus, lädt die Liste neu und meldet sie dem Bereich. Fehler stehen oben im Dialog. */
  const run = async (step: () => Promise<unknown>) => {
    setError(null);
    try {
      await step();
      await reload();
      onChanged();
    } catch (err) {
      setError(dialogErrorText(err));
    }
  };

  const move = (index: number, direction: -1 | 1) => {
    const current = accounts[index];
    const neighbor = accounts[index + direction];
    if (!current || !neighbor) return;
    void run(async () => {
      await api.updateBankAccount(current.id, { sortOrder: neighbor.sortOrder });
      await api.updateBankAccount(neighbor.id, { sortOrder: current.sortOrder });
    });
  };

  return (
    <Modal open onClose={onClose} label={t('balances.accounts.title')} className="balances-dialog balances-accounts">
      <h2>{t('balances.accounts.title')}</h2>
      {error !== null && <p className="hint warn" role="alert">{error}</p>}

      <ul className="balances-account-list">
        {accounts.map((account, index) => (
          <AccountRow
            key={account.id}
            account={account}
            first={index === 0}
            last={index === accounts.length - 1}
            ledgerAccounts={ledgerAccounts}
            onMove={(direction) => move(index, direction)}
            onPatch={(patch) => void run(() => api.updateBankAccount(account.id, patch))}
            onDelete={() => void run(() => api.deleteBankAccount(account.id))}
          />
        ))}
      </ul>

      <NewAccountForm
        ledgerAccounts={ledgerAccounts}
        onCreate={(input) => run(async () => {
          await api.createBankAccount(input);
        })}
      />

      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </Modal>
  );
}

function ledgerChoices(ledgerAccounts: Account[], current: number | null): MenuChoice<number>[] {
  const choices: MenuChoice<number>[] = [{ value: NO_LEDGER_ACCOUNT, label: t('balances.accounts.noLedgerAccount') }];
  for (const account of ledgerAccounts) {
    if (account.archived && account.id !== current) continue;
    choices.push({ value: account.id, label: account.name });
  }
  return choices;
}

function AccountRow({ account, first, last, ledgerAccounts, onMove, onPatch, onDelete }: {
  account: BankAccount;
  first: boolean;
  last: boolean;
  ledgerAccounts: Account[];
  onMove(direction: -1 | 1): void;
  onPatch(patch: Partial<{ name: string; iban: string | null; institution: string | null; kind: BankAccountKind; accountId: number | null; archived: boolean }>): void;
  onDelete(): void;
}) {
  const id = useId();
  // Textfelder speichern beim Verlassen, nur bei geändertem Wert; Enter verlässt das Feld.
  const saveText = (field: 'name' | 'iban' | 'institution', value: string) => {
    const current = account[field] ?? '';
    const clean = value.trim();
    if (clean === current) return;
    const empty = clean === '' ? null : clean;
    if (field === 'name') onPatch({ name: clean });
    else if (field === 'iban') onPatch({ iban: empty });
    else onPatch({ institution: empty });
  };
  const textField = (field: 'name' | 'iban' | 'institution', label: string) => (
    <div className="field">
      <label htmlFor={`${id}-${field}`}>{label}</label>
      <input
        id={`${id}-${field}`}
        defaultValue={account[field] ?? ''}
        onBlur={(e) => saveText(field, e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </div>
  );

  return (
    <li className={`balances-account${account.archived ? ' archived' : ''}`} aria-label={account.name}>
      <div className="balances-account-fields">
        {textField('name', t('balances.accounts.name'))}
        {textField('iban', t('balances.accounts.iban'))}
        {textField('institution', t('balances.accounts.institution'))}
        <div className="field">
          <SelectMenu
            label={t('balances.accounts.kind')}
            value={account.kind}
            choices={kindChoices()}
            onChange={(kind) => {
              if (kind !== account.kind) onPatch({ kind });
            }}
          />
        </div>
        <div className="field">
          <SelectMenu
            label={t('balances.accounts.ledgerAccount')}
            value={account.accountId ?? NO_LEDGER_ACCOUNT}
            choices={ledgerChoices(ledgerAccounts, account.accountId)}
            onChange={(value) => {
              const next = value === NO_LEDGER_ACCOUNT ? null : value;
              if (next !== account.accountId) onPatch({ accountId: next });
            }}
          />
        </div>
      </div>
      <div className="actions">
        <button type="button" className="btn icon-only" aria-label={t('balances.accounts.up')} disabled={first} onClick={() => onMove(-1)}>↑</button>
        <button type="button" className="btn icon-only" aria-label={t('balances.accounts.down')} disabled={last} onClick={() => onMove(1)}>↓</button>
        <button type="button" className="btn" onClick={() => onPatch({ archived: !account.archived })}>
          {account.archived ? t('balances.accounts.restore') : t('balances.accounts.archive')}
        </button>
        <button type="button" className="btn" onClick={onDelete}>{t('balances.accounts.delete')}</button>
        {account.archived && <span className="hint">{t('balances.accounts.archived')}</span>}
      </div>
    </li>
  );
}

function NewAccountForm({ ledgerAccounts, onCreate }: {
  ledgerAccounts: Account[];
  onCreate(input: { name: string; iban: string | null; institution: string | null; kind: BankAccountKind; accountId: number | null }): Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [iban, setIban] = useState('');
  const [institution, setInstitution] = useState('');
  const [kind, setKind] = useState<BankAccountKind>('giro');
  const [accountId, setAccountId] = useState<number>(NO_LEDGER_ACCOUNT);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() === '') return;
    await onCreate({
      name: name.trim(),
      iban: iban.trim() === '' ? null : iban.trim(),
      institution: institution.trim() === '' ? null : institution.trim(),
      kind,
      accountId: accountId === NO_LEDGER_ACCOUNT ? null : accountId,
    });
    setName('');
    setIban('');
    setInstitution('');
  };

  return (
    <form className="balances-new" aria-label={t('balances.accounts.new')} onSubmit={(e) => void submit(e)}>
      <h3>{t('balances.accounts.new')}</h3>
      <div className="field">
        <label htmlFor={`${id}-name`}>{t('balances.accounts.name')}</label>
        <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-iban`}>{t('balances.accounts.iban')}</label>
        <input id={`${id}-iban`} value={iban} onChange={(e) => setIban(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-institution`}>{t('balances.accounts.institution')}</label>
        <input id={`${id}-institution`} value={institution} onChange={(e) => setInstitution(e.target.value)} />
      </div>
      <div className="field">
        <SelectMenu label={t('balances.accounts.kind')} value={kind} choices={kindChoices()} onChange={(value) => setKind(value)} />
      </div>
      <div className="field">
        <SelectMenu
          label={t('balances.accounts.ledgerAccount')}
          value={accountId}
          choices={ledgerChoices(ledgerAccounts, null)}
          onChange={(value) => setAccountId(value)}
        />
      </div>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={name.trim() === ''}>{t('balances.accounts.add')}</button>
      </div>
    </form>
  );
}
