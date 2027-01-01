import { useState } from 'react';
import type { Account, BankAccount, BankAccountKind, Depot } from '@mosaix/core';
import type { AccountChoice, AccountChoices, StatementAccountProposal } from '@mosaix/core/statements';
import { kindChoices } from '../accounts/bankKind';
import { t, type MessageKey } from '../i18n';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { Segmented } from '../ui/Segmented';
import { accountOptions, initialAccountRow, toChoices, withKind, type AccountRow } from './accountOptions';
import { DocumentDepots } from './DocumentDepots';
import { documentChoicesMissing, type DocumentChoices, type DocumentProposals } from './documentModel';

/** Depots und Zinskonten der Broker-Belege; fehlt die Angabe, bleibt Weiter gesperrt. */
export interface DocumentStep {
  proposals: DocumentProposals;
  depots: Depot[];
  bankAccounts: BankAccount[];
  choices: DocumentChoices;
  onChange(next: DocumentChoices): void;
}

/** Konten-Schritt: je IBAN eine Zeile mit genau einer Auswahl „Konto“ und den nötigen Zusatzfeldern. */
export function StatementAccounts({ proposals, ledgerAccounts, documents, onBack, onNext }: {
  proposals: StatementAccountProposal[];
  ledgerAccounts: Account[];
  /** Ohne Broker-Belege entfällt der Abschnitt. */
  documents?: DocumentStep;
  onBack(): void;
  onNext(choices: AccountChoices): void;
}) {
  const open = proposals.filter((p) => !p.settled);
  const documentsMissing = documents !== undefined && documentChoicesMissing(documents.proposals, documents.choices);
  const active = ledgerAccounts.filter((a) => !a.archived);
  const [rows, setRows] = useState<Record<string, AccountRow>>(() =>
    Object.fromEntries(open.map((p) => [p.iban, initialAccountRow(p, active)])));
  const [ignored, setIgnored] = useState<Record<string, boolean>>({});
  // Mehrere Konten in den Auszügen: einzelne lassen sich auslassen, mindestens eines muss bleiben.
  const canIgnore = proposals.length > 1;

  const rowOf = (p: StatementAccountProposal): AccountRow => rows[p.iban] ?? initialAccountRow(p, active);
  const setRow = (iban: string, next: AccountRow) => setRows((prev) => ({ ...prev, [iban]: next }));
  const isIgnored = (p: StatementAccountProposal) => canIgnore && ignored[p.iban] === true;

  const current = Object.fromEntries(open.map((p) => [p.iban, rowOf(p)]));
  const proposed = toChoices(open, current, ledgerAccounts);
  const results = open.map((p): { iban: string; choice: AccountChoice | { ignore: true } | null } => ({
    iban: p.iban,
    choice: isIgnored(p) ? { ignore: true } : (proposed[p.iban] ?? null),
  }));
  const missing = results.some((r) => r.choice === null);
  // Dasselbe vorhandene Bankkonto darf nur einer IBAN gehören.
  const banks = results.flatMap((r) => (r.choice !== null && 'bank' in r.choice && 'bankAccountId' in r.choice.bank ? [r.choice.bank.bankAccountId] : []));
  const duplicate = new Set(banks).size !== banks.length;
  const allIgnored = open.length === proposals.length && open.length > 0 && open.every(isIgnored);

  function submit() {
    if (documentsMissing) return;
    const result: AccountChoices = {};
    for (const { iban, choice } of results) {
      if (choice === null) return;
      result[iban] = choice;
    }
    onNext(result);
  }

  const accountMenu = (p: StatementAccountProposal): MenuChoice<string>[] => [
    { value: '', label: t('statements.accounts.choose') },
    ...accountOptions(p, active),
  ];
  const looseMenu: MenuChoice<string>[] = [
    { value: '', label: t('statements.accounts.choose') },
    ...active.map((a): MenuChoice<string> => ({ value: `ledger:${a.id}`, label: a.name })),
    { value: 'new', label: t('statements.accounts.new') },
  ];
  const kindMenu: MenuChoice<string>[] = [
    { value: '', label: t('statements.accounts.kindChoose') },
    ...kindChoices(),
  ];

  // Art nur bei Buchungskonten, mit denen ein neues Bankkonto angelegt wird.
  const needsKind = (p: StatementAccountProposal, row: AccountRow) =>
    p.bankAccountId === null && (row.pick.startsWith('ledger:') || row.pick.startsWith('more:') || row.pick === 'new');

  function pickKind(p: StatementAccountProposal, row: AccountRow, value: string) {
    if (value === '') setRow(p.iban, { ...row, kind: null });
    else setRow(p.iban, withKind(p, active, row, value as BankAccountKind));
  }

  return (
    <div className="statement-accounts-step">
      {open.length > 0 && (
        <header className="step-head">
          <h3>{t('statements.accounts.title')}</h3>
          <p className="import-hint">{t('statements.accounts.hint')}</p>
        </header>
      )}
      {open.length > 0 && (
        <table className="account-table">
          <thead>
            <tr>
              <th>{t('statements.accounts.colStatement')}</th>
              <th>{t('statements.accounts.colAccount')}</th>
            </tr>
          </thead>
          <tbody>
            {open.map((p) => {
              const row = rowOf(p);
              const ignore = isIgnored(p);
              const kindKey = `balances.kind.${p.kind}` as MessageKey;
              return (
                <tr key={p.iban} className={ignore ? 'ignored' : undefined}>
                  <td>
                    <strong>{p.name}</strong>
                    <span className="statement-period"> {p.kind !== null ? `${t(kindKey)} · ` : ''}{p.iban}</span>
                    {canIgnore && (
                      <Segmented<'take' | 'ignore'>
                        label={t('statements.accounts.mode', { name: p.name })}
                        value={ignore ? 'ignore' : 'take'}
                        choices={[
                          { value: 'take', label: t('statements.accounts.take') },
                          { value: 'ignore', label: t('statements.accounts.ignore') },
                        ]}
                        onChange={(value) => setIgnored((prev) => ({ ...prev, [p.iban]: value === 'ignore' }))}
                      />
                    )}
                  </td>
                  <td>
                    <div className="account-field" aria-hidden={ignore} {...(ignore ? ({ inert: '' } as object) : {})}>
                      <div className="import-target">
                        <SelectMenu
                          label={t('statements.accounts.colAccount')}
                          hideLabel
                          value={row.pick}
                          choices={accountMenu(p)}
                          onChange={(value) => setRow(p.iban, { ...row, pick: value, touched: true })}
                        />
                        {row.pick.startsWith('loose:') && (
                          <SelectMenu
                            label={t('statements.accounts.colAccount')}
                            hideLabel
                            value={row.loose}
                            choices={looseMenu}
                            onChange={(value) => setRow(p.iban, { ...row, loose: value })}
                          />
                        )}
                        {row.loose === 'new' && (
                          <input
                            type="text"
                            className="cat-input"
                            aria-label={t('statements.accounts.name')}
                            value={row.looseName}
                            onChange={(event) => setRow(p.iban, { ...row, looseName: event.target.value })}
                          />
                        )}
                        {(row.pick === 'new' || row.pick.startsWith('more:')) && (
                          <input
                            type="text"
                            className="cat-input"
                            aria-label={t('statements.accounts.name')}
                            value={row.name}
                            onChange={(event) => setRow(p.iban, { ...row, name: event.target.value })}
                          />
                        )}
                        {needsKind(p, row) && (
                          <SelectMenu
                            label={t('balances.accounts.kind')}
                            hideLabel
                            value={row.kind ?? ''}
                            choices={kindMenu}
                            onChange={(value) => pickKind(p, row, value)}
                          />
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {documents !== undefined && (
        <DocumentDepots
          proposals={documents.proposals}
          depots={documents.depots}
          bankAccounts={documents.bankAccounts}
          choices={documents.choices}
          onChange={documents.onChange}
        />
      )}
      {duplicate && <p className="statement-rejection" role="alert">{t('statements.accounts.duplicate')}</p>}
      {allIgnored && <p className="statement-rejection" role="alert">{t('statements.accounts.allIgnored')}</p>}
      <div className="statement-actions spread">
        <button type="button" className="btn" onClick={onBack}>{t('import.back')}</button>
        <button type="button" className="btn primary" disabled={missing || duplicate || allIgnored || documentsMissing} onClick={submit}>
          {t('import.next')}
        </button>
      </div>
    </div>
  );
}
