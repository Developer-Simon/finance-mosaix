// Dialog „Depots“: Depots anlegen, umbenennen, einem Verrechnungskonto zuordnen, archivieren und löschen.
import { type CSSProperties, type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import type { BankAccount, Depot } from '@mosaix/core';
import { TextField } from '../accounts/AccountEntry';
import { DialogHead } from '../balances/DialogHead';
import type { BalancesApi } from '../api/balances';
import type { PortfolioApi } from '../api/portfolio';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';

type DepotRow = Depot & { used: boolean };

/** Auswahlwert „kein Verrechnungskonto“. Konto-Ids sind immer positiv. */
const NO_BANK = 0;

export interface DepotsDialogProps {
  api: PortfolioApi;
  balances: BalancesApi;
  /** Führt eine Änderung als Schritt im Verlauf aus und lädt die Seite neu. */
  commit(step: () => Promise<unknown>): Promise<void>;
  onClose(): void;
}

export function DepotsDialog({ api, balances, commit, onClose }: DepotsDialogProps) {
  useLocale();
  const [depots, setDepots] = useState<DepotRow[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [options, nextBanks] = await Promise.all([api.options(), balances.bankAccounts()]);
    setDepots(options.depots);
    setBanks(nextBanks);
  }, [api, balances]);

  useEffect(() => {
    reload().catch((err: unknown) => setError(errorText(err)));
  }, [reload]);

  /** Liefert false bei Ablehnung, damit ein Feld seinen gespeicherten Wert zurückbekommt. */
  const run = async (step: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await commit(step);
      await reload();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  };

  /** Aktive Bankkonten; ein bereits gewähltes archiviertes bleibt sichtbar. */
  const bankChoices = (selected: number | null): MenuChoice<number>[] => [
    { value: NO_BANK, label: t('portfolio.depots.noBank') },
    ...banks.filter((bank) => !bank.archived || bank.id === selected).map((bank) => ({ value: bank.id, label: bank.name, icon: 'bank' as const })),
  ];

  return (
    <Modal open onClose={onClose} label={t('portfolio.depots.title')} className="balances-dialog balances-accounts">
      <DialogHead icon="depot" title={t('portfolio.depots.title')} subtitle={t('portfolio.depots.subtitle')} />
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}

      <ul className="balances-account-list">
        {depots.map((depot, index) => (
          <DepotEntry
            key={depot.id}
            depot={depot}
            index={index}
            bankName={banks.find((bank) => bank.id === depot.bankAccountId)?.name ?? null}
            choices={bankChoices(depot.bankAccountId)}
            onPatch={(patch) => run(() => api.updateDepot(depot.id, patch))}
            onDelete={() => void run(() => api.removeDepot(depot.id))}
          />
        ))}
      </ul>

      <NewDepotForm choices={bankChoices(null)} onAdd={(name, bankAccountId) => run(() => api.createDepot({ name, bankAccountId }))} />
    </Modal>
  );
}

function DepotEntry({ depot, index, bankName, choices, onPatch, onDelete }: {
  depot: DepotRow;
  index: number;
  bankName: string | null;
  choices: MenuChoice<number>[];
  onPatch(patch: { name?: string; bankAccountId?: number | null; archived?: boolean }): Promise<boolean>;
  onDelete(): void;
}) {
  const [editing, setEditing] = useState(false);
  const archiveLabel = depot.archived ? t('portfolio.depots.restore') : t('portfolio.depots.archive');
  const deleteLabel = depot.used ? t('portfolio.depots.deleteUsed') : t('portfolio.depots.delete');
  return (
    <li className={`balances-account${depot.archived ? ' archived' : ''}`} aria-label={depot.name} style={{ '--i': index } as CSSProperties}>
      <div className="acct-main">
        <span className="acct-kind" aria-hidden="true"><Icon name="depot" /></span>
        <div className="acct-title">
          <strong>{depot.name}{depot.archived && <em>{t('accounts.archived')}</em>}</strong>
          <span>{bankName ?? t('portfolio.depots.noBank')}</span>
        </div>
        <div className="acct-tools">
          <button type="button" className="btn icon-only" aria-expanded={editing} aria-label={t('accounts.edit')} title={t('accounts.edit')} onClick={() => setEditing(!editing)}>
            <Icon name="edit" />
          </button>
          <button type="button" className="btn icon-only" aria-label={archiveLabel} title={archiveLabel} onClick={() => void onPatch({ archived: !depot.archived })}>
            <Icon name="archive" />
          </button>
          <button type="button" className="btn icon-only danger" aria-label={deleteLabel} title={deleteLabel} disabled={depot.used} onClick={onDelete}>
            <Icon name="trash" />
          </button>
        </div>
      </div>
      <div className={`acct-edit${editing ? ' open' : ''}`} {...(editing ? {} : ({ inert: '' } as object))}>
        <div className="acct-edit-inner">
          <div className="balances-account-fields">
            <TextField label={t('accounts.name')} saved={depot.name} required onSave={(name) => onPatch({ name })} />
            <div className="field">
              <SelectMenu
                label={t('portfolio.depots.bank')}
                className="stacked fill"
                value={depot.bankAccountId ?? NO_BANK}
                choices={choices}
                onChange={(id) => {
                  const bankAccountId = id === NO_BANK ? null : id;
                  if (bankAccountId !== depot.bankAccountId) void onPatch({ bankAccountId });
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

function NewDepotForm({ choices, onAdd }: { choices: MenuChoice<number>[]; onAdd(name: string, bankAccountId: number | null): Promise<boolean> }) {
  const id = useId();
  const [name, setName] = useState('');
  const [bank, setBank] = useState(NO_BANK);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean === '') return;
    if (await onAdd(clean, bank === NO_BANK ? null : bank)) {
      setName('');
      setBank(NO_BANK);
    }
  };

  return (
    <form className="balances-new" aria-label={t('portfolio.depots.new')} onSubmit={(e) => void submit(e)}>
      <h3><Icon name="plus" />{t('portfolio.depots.new')}</h3>
      <div className="balances-account-fields">
        <div className="field">
          <label htmlFor={id}>{t('accounts.name')}</label>
          <input id={id} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <SelectMenu label={t('portfolio.depots.bank')} className="stacked fill" value={bank} choices={choices} onChange={(value) => setBank(Number(value))} />
        </div>
      </div>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={name.trim() === ''}>{t('accounts.create')}</button>
      </div>
    </form>
  );
}
