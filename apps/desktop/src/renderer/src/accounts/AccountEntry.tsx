import { type CSSProperties, type FormEvent, useEffect, useId, useState } from 'react';
import type { Account, BankAccount, BankAccountInput, BankAccountKind } from '@mosaix/core';
import type { BankAccountPatch } from '../api/balances';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { RateField } from './RateField';
import { KIND_ICON, kindChoices } from './bankKind';
import type { AccountItem } from './groupAccounts';

export interface AccountEntryProps {
  item: AccountItem;
  index: number;
  /** Paar mit offenem Hinweis (IBAN oder Institut fehlen noch). */
  hint: boolean;
  /** Erster und letzter Eintrag der Reihenfolge: deaktiviert den Pfeil nach oben bzw. unten. */
  first: boolean;
  last: boolean;
  /** Verschiebt den Eintrag mit seinem Nachbarn. Fehlt beim Buchungskonto ohne Bankkonto. */
  onMove?(direction: -1 | 1): void;
  /** Alle übrigen Buchungskonten, für „Zusammenführen mit“. */
  others: Account[];
  onSeen(bankId: number): void;
  /** Ändert den Namen des Buchungskontos; liefert false bei Fehler. */
  onRename(name: string): Promise<boolean>;
  onArchive(): void;
  onDelete(): void;
  /** Ändert ein Bankkonto des Paares; liefert false bei Fehler. */
  onBankPatch(bank: BankAccount, patch: BankAccountPatch): Promise<boolean>;
  /** Ändert den Zinssatz eines Bankkontos des Paares als Text; leer löscht ihn. Liefert false bei Fehler. */
  onRate(bankId: number, text: string): Promise<boolean>;
  /** Legt ein Bankkonto an, das diesem Buchungskonto zugeordnet wird; liefert false bei Fehler. */
  onAddBank(input: BankAccountInput): Promise<boolean>;
  /** Führt dieses Buchungskonto in das Ziel zusammen; liefert false bei Fehler. */
  onMerge(targetId: number): Promise<boolean>;
}

/** Auswahlwert „noch kein Zielkonto“; Konto-Ids sind immer positiv. */
const NO_TARGET = 0;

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
export function TextField({ label, saved, required = false, onSave }: {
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

/** Formular „Bankkonto hinzufügen“. Bei einem Konto ohne Bankkonto ist der Name schon mit dem Kontonamen belegt. */
function AddBankForm({ presetName, onAdd }: { presetName: string; onAdd(input: BankAccountInput): Promise<boolean> }) {
  const id = useId();
  const [name, setName] = useState(presetName);
  const [iban, setIban] = useState('');
  const [institution, setInstitution] = useState('');
  const [kind, setKind] = useState<BankAccountKind>('giro');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean === '') return;
    // Bei Fehler bleiben die Eingaben stehen, damit sie korrigiert werden können.
    if (await onAdd({ name: clean, iban: iban.trim() || null, institution: institution.trim() || null, kind })) {
      setName('');
      setIban('');
      setInstitution('');
    }
  };

  return (
    <form className="acct-add" aria-label={t('balances.accounts.addTitle')} onSubmit={(e) => void submit(e)}>
      <div className="balances-account-fields">
        <div className="field">
          <label htmlFor={`${id}-name`}>{t('accounts.name')}</label>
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
      </div>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={name.trim() === ''}>{t('balances.accounts.add')}</button>
      </div>
    </form>
  );
}

/** Ein Eintrag im Dialog „Konten“: Paar, Gruppe oder Buchungskonto ohne Bankkonto. */
export function AccountEntry({ item, index, hint, first, last, onMove, others, onSeen, onRename, onArchive, onDelete, onBankPatch, onRate, onAddBank, onMerge }: AccountEntryProps) {
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState(NO_TARGET);
  const { account, archived } = item;
  // Das Paar hat genau ein Bankkonto; bei Gruppe und Konto ohne Bankkonto bleibt `pair` leer.
  const pair = item.kind === 'pair' ? item.banks[0] : undefined;
  const iconName = pair ? KIND_ICON[pair.kind] : 'wallet';
  const toggleLabel = archived ? t('balances.accounts.restore') : t('balances.accounts.archive');
  const mergeChoices: MenuChoice<number>[] = [
    { value: NO_TARGET, label: t('accounts.mergeNone') },
    ...others.map((other) => ({ value: other.id, label: other.name })),
  ];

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
          {onMove && (
            <>
              <button type="button" className="btn icon-only" aria-label={t('balances.accounts.up')} title={t('balances.accounts.up')} disabled={first} onClick={() => onMove(-1)}><Icon name="up" /></button>
              <button type="button" className="btn icon-only" aria-label={t('balances.accounts.down')} title={t('balances.accounts.down')} disabled={last} onClick={() => onMove(1)}><Icon name="down" /></button>
            </>
          )}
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
                <RateField
                  saved={pair.rateMilli}
                  onSave={(text) => onRate(pair.id, text)}
                  hint={pair.kind !== 'savings'}
                  changes={pair.rateChanges}
                  onChanges={(rateChanges) => onBankPatch(pair, { rateChanges })}
                />
                {pair.name !== account.name && <p className="acct-bank-note">{t('accounts.dlg.bankName', { name: pair.name })}</p>}
              </>
            )}
            <div className="field merge-field">
              <SelectMenu
                label={t('accounts.mergeInto')}
                className="stacked fill"
                value={target}
                choices={mergeChoices}
                onChange={(value) => setTarget(Number(value))}
              />
              <button
                type="button"
                className="btn with-icon"
                disabled={target === NO_TARGET}
                onClick={() => void onMerge(target).then((ok) => {
                  if (ok) setTarget(NO_TARGET);
                })}
              ><Icon name="merge" />{t('accounts.mergeDo')}</button>
            </div>
          </div>
          <div className="acct-actions">
            <button type="button" className="btn with-icon" aria-expanded={adding} onClick={() => setAdding(!adding)}>
              <Icon name="plus" />{t('balances.accounts.addTitle')}
            </button>
            {pair && (
              <button type="button" className="btn" onClick={() => void onBankPatch(pair, { accountId: null })}>{t('accounts.dlg.detach')}</button>
            )}
          </div>
          {adding && <AddBankForm presetName={item.kind === 'plain' ? account.name : ''} onAdd={onAddBank} />}
        </div>
      </div>
    </li>
  );
}
