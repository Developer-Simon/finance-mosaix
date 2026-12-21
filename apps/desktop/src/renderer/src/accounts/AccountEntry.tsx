import { type CSSProperties, useEffect, useId, useState } from 'react';
import type { BankAccount } from '@mosaix/core';
import type { BankAccountPatch } from '../api/balances';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { SelectMenu } from '../ui/SelectMenu';
import { KIND_ICON, kindChoices } from './bankKind';
import type { AccountItem } from './groupAccounts';

export interface AccountEntryProps {
  item: AccountItem;
  index: number;
  /** Paar mit offenem Hinweis (IBAN oder Institut fehlen noch). */
  hint: boolean;
  onSeen(bankId: number): void;
  /** Ändert den Namen des Buchungskontos; liefert false bei Fehler. */
  onRename(name: string): Promise<boolean>;
  onArchive(): void;
  onDelete(): void;
  /** Ändert ein Bankkonto des Paares; liefert false bei Fehler. */
  onBankPatch(bank: BankAccount, patch: BankAccountPatch): Promise<boolean>;
}

/** Zweite Zeile: Paar mit Institut und IBAN, Gruppe mit Anzahl, sonst „Kein Bankkonto“. */
function secondLine(item: AccountItem, hint: boolean): string {
  if (item.kind === 'group') return t('accounts.dlg.bankCount', { n: item.banks.length });
  if (item.kind === 'plain') return t('accounts.dlg.noBank');
  if (hint) return t('balances.accounts.fillIn');
  const bank = item.banks[0];
  if (!bank) return t('accounts.dlg.noBank');
  return [bank.institution, bank.iban].filter(Boolean).join(' · ') || t('balances.accounts.noIban');
}

/** Ein Textfeld speichert beim Verlassen und bei Enter. Nach einem Fehler zeigt es wieder den gespeicherten Wert. */
function TextField({ label, saved, required = false, onSave }: {
  label: string;
  saved: string;
  /** Leerer Wert wird nicht gespeichert, das Feld springt zurück. */
  required?: boolean;
  onSave(value: string): Promise<boolean>;
}) {
  const id = useId();
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);

  const commit = async () => {
    const clean = draft.trim();
    if (clean === saved) return;
    if (required && clean === '') {
      setDraft(saved);
      return;
    }
    const ok = await onSave(clean);
    if (!ok) setDraft(saved);
  };

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </div>
  );
}

/** Ein Eintrag im Dialog „Konten“: Paar, Gruppe oder Buchungskonto ohne Bankkonto. */
export function AccountEntry({ item, index, hint, onSeen, onRename, onArchive, onDelete, onBankPatch }: AccountEntryProps) {
  const [editing, setEditing] = useState(false);
  const { account, archived } = item;
  // Das Paar hat genau ein Bankkonto; bei Gruppe und Konto ohne Bankkonto bleibt `pair` leer.
  const pair = item.kind === 'pair' ? item.banks[0] : undefined;
  const iconName = pair ? KIND_ICON[pair.kind] : 'wallet';
  const toggleLabel = archived ? t('balances.accounts.restore') : t('balances.accounts.archive');

  return (
    <li
      className={`balances-account${archived ? ' archived' : ''}`}
      aria-label={account.name}
      style={{ '--i': index } as CSSProperties}
    >
      <div className="acct-main">
        <span className={`acct-kind${hint ? ' notify' : ''}`} aria-hidden="true"><Icon name={iconName} />{hint && <i className="notify-dot" />}</span>
        <div className="acct-title">
          <strong>{account.name}{archived && <em>{t('accounts.archived')}</em>}</strong>
          <span className={hint ? 'acct-fill' : undefined}>{secondLine(item, hint)}</span>
        </div>
        <div className="acct-tools">
          <button
            type="button"
            className="btn icon-only"
            aria-expanded={editing}
            aria-label={t('accounts.edit')}
            title={t('accounts.edit')}
            onClick={() => {
              if (!editing && hint && pair) onSeen(pair.id);
              setEditing(!editing);
            }}
          ><Icon name="edit" /></button>
          <button type="button" className="btn icon-only" aria-label={toggleLabel} title={toggleLabel} onClick={onArchive}><Icon name="archive" /></button>
          <button type="button" className="btn icon-only danger" aria-label={t('balances.accounts.delete')} title={t('balances.accounts.delete')} onClick={onDelete}><Icon name="trash" /></button>
        </div>
      </div>
      <div className={`acct-edit${editing ? ' open' : ''}`} {...(editing ? {} : ({ inert: '' } as object))}>
        <div className="acct-edit-inner">
          <div className="balances-account-fields">
            <TextField label={t('accounts.name')} saved={account.name} required onSave={onRename} />
            {pair && (
              <>
                <TextField label={t('balances.accounts.institution')} saved={pair.institution ?? ''} onSave={(value) => onBankPatch(pair, { institution: value === '' ? null : value })} />
                <TextField label={t('balances.accounts.iban')} saved={pair.iban ?? ''} onSave={(value) => onBankPatch(pair, { iban: value === '' ? null : value })} />
                <div className="field">
                  <SelectMenu
                    label={t('balances.accounts.kind')}
                    className="stacked fill"
                    value={pair.kind}
                    choices={kindChoices()}
                    onChange={(kind) => {
                      if (kind !== pair.kind) void onBankPatch(pair, { kind });
                    }}
                  />
                </div>
                {pair.name !== account.name && <p className="acct-bank-note">{t('accounts.dlg.bankName', { name: pair.name })}</p>}
              </>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
