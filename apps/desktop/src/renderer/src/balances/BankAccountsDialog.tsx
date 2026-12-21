import { type CSSProperties, type FormEvent, useEffect, useId, useState } from 'react';
import type { Account, BankAccount, BankAccountKind } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { t, useLocale } from '../i18n';
import { Icon, type IconName } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { markSeen, pendingHints } from './bankHints';
import { MergeDialog } from './MergeDialog';
import { DialogHead } from './DialogHead';
import { dialogErrorText } from './errorText';

export interface BankAccountsDialogProps {
  /** Buch, in dem die gesehenen Hinweise gemerkt werden. */
  bookId?: string;
  api: BalancesApi;
  ledger: LedgerApi;
  onClose(): void;
  onChanged(): void;
}

/** Auswahlwert für „Kein Buchungskonto“, also accountId null. Konto-Ids sind immer positiv. */
const NO_LEDGER_ACCOUNT = 0;

/** Auswahl der Art; als Funktion, damit die Beschriftung der aktiven Sprache folgt. */
export function kindChoices(): MenuChoice<BankAccountKind>[] {
  return [
    { value: 'giro', label: t('balances.kind.giro'), icon: KIND_ICON.giro },
    { value: 'savings', label: t('balances.kind.savings'), icon: KIND_ICON.savings },
    { value: 'broker_cash', label: t('balances.kind.broker_cash'), icon: KIND_ICON.broker_cash },
  ];
}

const KIND_ICON: Record<BankAccountKind, IconName> = { giro: 'card', savings: 'coins', broker_cash: 'chart' };

/** Dialog „Bankkonten verwalten“: anlegen, bearbeiten, umsortieren, archivieren und löschen. */
export function BankAccountsDialog({ bookId = '', api, ledger, onClose, onChanged }: BankAccountsDialogProps) {
  useLocale();
  const [, setSeenTick] = useState(0);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [merge, setMerge] = useState<{ source: BankAccount; target: BankAccount } | null>(null);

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

  // Ein Hinweis-Punkt gilt, bis das Bearbeiten des Kontos geöffnet wurde.
  const hinted = new Set(pendingHints(accounts, bookId).map((a) => a.id));

  return (
    <Modal open onClose={onClose} label={t('balances.accounts.title')} className="balances-dialog balances-accounts">
      <DialogHead icon="bank" title={t('balances.accounts.title')} subtitle={t('balances.accounts.subtitle')} />
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}

      <ul className="balances-account-list">
        {accounts.map((account, index) => (
          <AccountRow
            key={account.id}
            index={index}
            hint={hinted.has(account.id)}
            onSeen={() => {
              markSeen(bookId, account.id);
              setSeenTick((n) => n + 1);
              onChanged();
            }}
            account={account}
            first={index === 0}
            last={index === accounts.length - 1}
            ledgerAccounts={ledgerAccounts}
            mergeTargets={accounts.filter((other) => other.id !== account.id && !(other.iban !== null && account.iban !== null))}
            onMerge={(target) => setMerge({ source: account, target })}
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
        <button type="button" className="btn primary" onClick={onClose}>{t('balances.accounts.done')}</button>
      </div>

      {merge !== null && (
        <MergeDialog
          api={api}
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

function ledgerChoices(ledgerAccounts: Account[], current: number | null): MenuChoice<number>[] {
  const choices: MenuChoice<number>[] = [{ value: NO_LEDGER_ACCOUNT, label: t('balances.accounts.noLedgerAccount') }];
  for (const account of ledgerAccounts) {
    if (account.archived && account.id !== current) continue;
    choices.push({ value: account.id, label: account.name });
  }
  return choices;
}

function AccountRow({ account, index, hint, onSeen, first, last, ledgerAccounts, mergeTargets, onMerge, onMove, onPatch, onDelete }: {
  account: BankAccount;
  index: number;
  hint: boolean;
  onSeen(): void;
  first: boolean;
  last: boolean;
  ledgerAccounts: Account[];
  /** Konten, mit denen sich dieses zusammenlegen lässt (höchstens eine Seite mit IBAN). */
  mergeTargets: BankAccount[];
  onMerge(target: BankAccount): void;
  onMove(direction: -1 | 1): void;
  onPatch(patch: Partial<{ name: string; iban: string | null; institution: string | null; kind: BankAccountKind; accountId: number | null; archived: boolean }>): void;
  onDelete(): void;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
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
  const detail = [account.institution, account.iban].filter(Boolean).join(' · ') || t('balances.accounts.noIban');

  return (
    <li
      className={`balances-account${account.archived ? ' archived' : ''}`}
      aria-label={account.name}
      style={{ '--i': index } as CSSProperties}
    >
      <div className="acct-main">
        <span className={`acct-kind${hint ? ' notify' : ''}`} aria-hidden="true"><Icon name={KIND_ICON[account.kind]} />{hint && <i className="notify-dot" />}</span>
        <div className="acct-title">
          <strong>{account.name}{account.archived && <em>{t('balances.accounts.archived')}</em>}</strong>
          <span className={hint ? 'acct-fill' : undefined}>{hint ? t('balances.accounts.fillIn') : detail}</span>
        </div>
        <div className="acct-ledger">
          <SelectMenu
            label={t('balances.accounts.ledgerAccount')}
            hideLabel
            value={account.accountId ?? NO_LEDGER_ACCOUNT}
            choices={ledgerChoices(ledgerAccounts, account.accountId)}
            onChange={(value) => {
              const next = value === NO_LEDGER_ACCOUNT ? null : value;
              if (next !== account.accountId) onPatch({ accountId: next });
            }}
          />
        </div>
        <div className="acct-tools">
          <button type="button" className="btn icon-only" aria-label={t('balances.accounts.up')} title={t('balances.accounts.up')} disabled={first} onClick={() => onMove(-1)}><Icon name="up" /></button>
          <button type="button" className="btn icon-only" aria-label={t('balances.accounts.down')} title={t('balances.accounts.down')} disabled={last} onClick={() => onMove(1)}><Icon name="down" /></button>
          <button type="button" className="btn icon-only" aria-expanded={editing} aria-label={t('balances.accounts.edit')} title={t('balances.accounts.edit')} onClick={() => {
            if (!editing && hint) onSeen();
            setEditing(!editing);
          }}><Icon name="edit" /></button>
          <button
            type="button"
            className="btn icon-only"
            aria-label={account.archived ? t('balances.accounts.restore') : t('balances.accounts.archive')}
            title={account.archived ? t('balances.accounts.restore') : t('balances.accounts.archive')}
            onClick={() => onPatch({ archived: !account.archived })}
          ><Icon name="archive" /></button>
          <button type="button" className="btn icon-only danger" aria-label={t('balances.accounts.delete')} title={t('balances.accounts.delete')} onClick={onDelete}><Icon name="trash" /></button>
        </div>
      </div>
      <div className={`acct-edit${editing ? ' open' : ''}`} {...(editing ? {} : ({ inert: '' } as object))}>
        <div className="acct-edit-inner">
          <div className="balances-account-fields">
            {textField('name', t('balances.accounts.name'))}
            {textField('institution', t('balances.accounts.institution'))}
            {textField('iban', t('balances.accounts.iban'))}
            {mergeTargets.length > 0 && (
              <div className="field">
                <SelectMenu
                  label={t('balances.accounts.merge')}
                  className="stacked fill"
                  value={NO_LEDGER_ACCOUNT}
                  choices={[
                    { value: NO_LEDGER_ACCOUNT, label: t('balances.accounts.merge') },
                    ...mergeTargets.map((other) => ({ value: other.id, label: other.name })),
                  ]}
                  onChange={(id) => {
                    const target = mergeTargets.find((other) => other.id === id);
                    if (target) onMerge(target);
                  }}
                />
              </div>
            )}
            <div className="field">
              <SelectMenu
                label={t('balances.accounts.kind')}
                className="stacked fill"
                value={account.kind}
                choices={kindChoices()}
                onChange={(kind) => {
                  if (kind !== account.kind) onPatch({ kind });
                }}
              />
            </div>
          </div>
        </div>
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
      <h3><Icon name="plus" />{t('balances.accounts.addTitle')}</h3>
      <div className="balances-account-fields">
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
        <SelectMenu label={t('balances.accounts.kind')} className="stacked fill" value={kind} choices={kindChoices()} onChange={(value) => setKind(value)} />
      </div>
      <div className="field wide">
        <SelectMenu
          label={t('balances.accounts.ledgerAccount')}
          className="stacked fill"
          value={accountId}
          choices={ledgerChoices(ledgerAccounts, null)}
          onChange={(value) => setAccountId(value)}
        />
      </div>
      </div>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={name.trim() === ''}>{t('balances.accounts.add')}</button>
      </div>
    </form>
  );
}
