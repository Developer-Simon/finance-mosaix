import { type CSSProperties, useState } from 'react';
import type { Account, BankAccount } from '@mosaix/core';
import type { BankAccountPatch } from '../api/balances';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { KIND_ICON, kindChoices } from './bankKind';
import { TextField } from './AccountEntry';
import { RateField } from './RateField';

/** Auswahlwert „Konto wählen“ (noch nichts gewählt). Konto-Ids sind immer positiv. */
const NO_ACCOUNT = 0;
/** Auswahlwert „Neues Konto“ im Auswahlmenü einer nicht zugeordneten Bank. */
const NEW_ACCOUNT = -1;

export interface BankEntryProps {
  bank: BankAccount;
  index: number;
  /** IBAN oder Institut fehlen noch. */
  hint: boolean;
  /** Bankkonten, mit denen dieses zusammengelegt werden kann; `label` ist die Beschriftung im Menü. */
  mergeTargets: { bank: BankAccount; label: string }[];
  /** Ohne Zuordnung: das Auswahlmenü „Konto wählen“ erscheint; in einer Gruppe nicht. */
  unassigned: boolean;
  /** Aktive Buchungskonten für „Konto wählen“. */
  accounts: Account[];
  first: boolean;
  last: boolean;
  /** Tauscht das Bankkonto mit seinem Nachbarn innerhalb seiner Gruppe bzw. des Abschnitts. */
  onMove(direction: -1 | 1): void;
  onSeen(): void;
  /** Ändert das Bankkonto; liefert false bei Fehler. */
  onPatch(patch: BankAccountPatch): Promise<boolean>;
  /** Ändert den Zinssatz des Bankkontos in Prozent als Text; leer löscht ihn. Liefert false bei Fehler. */
  onRate(bankId: number, text: string): Promise<boolean>;
  /** Legt ein Buchungskonto mit diesem Bankkonto an; liefert false bei Fehler. */
  onCreateAccount(): Promise<boolean>;
  onDelete(): void;
  onMerge(target: BankAccount): void;
}

/** Ein Bankkonto unter seinem Buchungskonto (Gruppe) oder im Abschnitt „Ohne Zuordnung“. */
export function BankEntry({
  bank, index, hint, mergeTargets, unassigned, accounts, first, last, onMove, onSeen, onPatch, onRate, onCreateAccount, onDelete, onMerge,
}: BankEntryProps) {
  const [editing, setEditing] = useState(false);
  const toggleLabel = bank.archived ? t('balances.accounts.restore') : t('balances.accounts.archive');
  const detail = [bank.institution, bank.iban].filter(Boolean).join(' · ') || t('balances.accounts.noIban');
  const assignChoices: MenuChoice<number>[] = [
    { value: NO_ACCOUNT, label: t('accounts.dlg.pickAccount') },
    ...accounts.map((account) => ({ value: account.id, label: account.name })),
    { value: NEW_ACCOUNT, label: t('accounts.addTitle') },
  ];
  const mergeChoices: MenuChoice<number>[] = [
    { value: NO_ACCOUNT, label: t('balances.accounts.merge') },
    ...mergeTargets.map(({ bank: other, label }) => ({ value: other.id, label })),
  ];

  return (
    <li
      className={`balances-account balances-bank${bank.archived ? ' archived' : ''}`}
      aria-label={bank.name}
      style={{ '--i': index } as CSSProperties}
    >
      <div className="acct-main">
        <span className={`acct-kind${hint ? ' notify' : ''}`} aria-hidden="true"><Icon name={KIND_ICON[bank.kind]} />{hint && <i className="notify-dot" />}</span>
        <div className="acct-title">
          <strong>{bank.name}{bank.archived && <em>{t('accounts.archived')}</em>}</strong>
          <span className={hint ? 'acct-fill' : undefined}>{hint ? t('balances.accounts.fillIn') : detail}</span>
        </div>
        {unassigned && (
          <div className="acct-ledger">
            <SelectMenu
              label={t('balances.accounts.ledgerAccount')}
              hideLabel
              value={NO_ACCOUNT}
              choices={assignChoices}
              onChange={(value) => {
                if (value === NEW_ACCOUNT) void onCreateAccount();
                else if (value !== NO_ACCOUNT) void onPatch({ accountId: value });
              }}
            />
          </div>
        )}
        <div className="acct-tools">
          <button type="button" className="btn icon-only" aria-label={t('balances.accounts.up')} title={t('balances.accounts.up')} disabled={first} onClick={() => onMove(-1)}><Icon name="up" /></button>
          <button type="button" className="btn icon-only" aria-label={t('balances.accounts.down')} title={t('balances.accounts.down')} disabled={last} onClick={() => onMove(1)}><Icon name="down" /></button>
          <button
            type="button"
            className="btn icon-only"
            aria-expanded={editing}
            aria-label={t('accounts.edit')}
            title={t('accounts.edit')}
            onClick={() => {
              if (!editing && hint) onSeen();
              setEditing(!editing);
            }}
          ><Icon name="edit" /></button>
          <button type="button" className="btn icon-only" aria-label={toggleLabel} title={toggleLabel} onClick={() => void onPatch({ archived: !bank.archived })}><Icon name="archive" /></button>
          <button type="button" className="btn icon-only danger" aria-label={t('balances.accounts.delete')} title={t('balances.accounts.delete')} onClick={onDelete}><Icon name="trash" /></button>
        </div>
      </div>
      <div className={`acct-edit${editing ? ' open' : ''}`} {...(editing ? {} : ({ inert: '' } as object))}>
        <div className="acct-edit-inner">
          <div className="balances-account-fields">
            <TextField label={t('accounts.name')} saved={bank.name} required onSave={(name) => onPatch({ name })} />
            <TextField label={t('balances.accounts.institution')} saved={bank.institution ?? ''} onSave={(value) => onPatch({ institution: value === '' ? null : value })} />
            <TextField label={t('balances.accounts.iban')} saved={bank.iban ?? ''} onSave={(value) => onPatch({ iban: value === '' ? null : value })} />
            <div className="field">
              <SelectMenu
                label={t('balances.accounts.kind')}
                className="stacked fill"
                value={bank.kind}
                choices={kindChoices()}
                onChange={(kind) => {
                  if (kind !== bank.kind) void onPatch({ kind });
                }}
              />
            </div>
            <RateField
              saved={bank.rateMilli}
              onSave={(text) => onRate(bank.id, text)}
              hint={bank.kind !== 'savings'}
              changes={bank.rateChanges}
              onChanges={(rateChanges) => onPatch({ rateChanges })}
            />
            {mergeTargets.length > 0 && (
              <div className="field">
                <SelectMenu
                  label={t('balances.accounts.merge')}
                  className="stacked fill"
                  value={NO_ACCOUNT}
                  choices={mergeChoices}
                  onChange={(id) => {
                    const target = mergeTargets.find((entry) => entry.bank.id === id);
                    if (target) onMerge(target.bank);
                  }}
                />
              </div>
            )}
          </div>
          {!unassigned && (
            <div className="acct-actions">
              <button type="button" className="btn" onClick={() => void onPatch({ accountId: null })}>{t('accounts.dlg.detach')}</button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
