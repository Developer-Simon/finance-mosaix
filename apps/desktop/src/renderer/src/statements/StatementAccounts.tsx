import { useState } from 'react';
import type { Account, BankAccountKind } from '@mosaix/core';
import type { AccountChoice, AccountChoices, AccountIgnore, LedgerTarget, StatementAccountProposal } from '@mosaix/core/statements';
import { kindChoices } from '../balances/BankAccountsDialog';
import { t, type MessageKey } from '../i18n';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { Segmented } from '../ui/Segmented';

/**
 * Auswahl einer Zeile: Bankkonto „create“ oder „id:<Id>“, Art („“ offen, sonst die Art des neuen Bankkontos),
 * Buchungskonto „“ (offen), „id:<Id>“, „new“ mit Name oder „like“. accountManual merkt, ob das Buchungskonto von Hand gewählt wurde.
 */
interface Row {
  bank: string;
  bankName: string;
  kind: BankAccountKind | '';
  /** „“ (offen), „id:<Id>“, „new“ (mit Name) oder „like“ (Name des Bankkontos). */
  account: string;
  accountName: string;
  accountManual: boolean;
  /** Dieses Konto des Auszugs nicht übernehmen. */
  ignore: boolean;
}

function initialRow(p: StatementAccountProposal): Row {
  const bank = 'bankAccountId' in p.bank ? `id:${p.bank.bankAccountId}` : 'create';
  const bankName = 'create' in p.bank ? p.bank.create.name : '';
  const kind = p.kind ?? '';
  let account = '';
  let accountName = '';
  if (typeof p.account === 'number') account = `id:${p.account}`;
  else if (typeof p.account === 'string') {
    account = 'new';
    accountName = p.account.slice(4);
  }
  return { bank, bankName, kind, account, accountName, accountManual: false, ignore: false };
}

/** Id hinter „id:<Id>“, sonst null. */
function idOf(value: string): number | null {
  return value.startsWith('id:') ? Number(value.slice(3)) : null;
}

/** Buchungskonto, das ein Excel-Bankkonto ohne IBAN fest vorgibt. */
function lockedAccountOf(p: StatementAccountProposal, row: Row): number | null {
  const id = idOf(row.bank);
  if (id === null || p.bankAccountId !== null) return null;
  return p.withoutIban.find((w) => w.id === id)?.accountId ?? null;
}

/** Name des Bankkontos, soweit schon bekannt: der eingegebene Name oder der des gewählten Excel-Bankkontos. */
function bankNameOf(p: StatementAccountProposal, row: Row): string {
  if (p.bankAccountId !== null) return '';
  if (row.bank === 'create') return row.bankName.trim();
  const id = idOf(row.bank);
  return id === null ? '' : (p.withoutIban.find((w) => w.id === id)?.name ?? '');
}

/** Zuordnung einer Zeile in der Form des Servers, sonst null, solange eine Auswahl fehlt. */
function choiceOf(p: StatementAccountProposal, row: Row, ledgerAccounts: Account[]): AccountChoice | AccountIgnore | null {
  if (row.ignore) return { ignore: true };
  let bank: AccountChoice['bank'];
  if (p.bankAccountId !== null) {
    bank = { bankAccountId: p.bankAccountId };
  } else if (row.bank === 'create') {
    const name = row.bankName.trim();
    if (name === '') return null;
    // Offene Art: keine Zuordnung, bis eine gewählt ist.
    if (row.kind === '') return null;
    bank = { create: { name, kind: row.kind } };
  } else {
    const id = idOf(row.bank);
    if (id === null) return null;
    bank = { bankAccountId: id };
  }
  let account: LedgerTarget;
  if (row.account === 'like') {
    // Das Buchungskonto heißt wie das Bankkonto; gibt es den Namen schon, wird dieses Konto genommen.
    const name = bankNameOf(p, row);
    if (name === '') return null;
    const same = ledgerAccounts.find((a) => !a.archived && a.name.toLowerCase() === name.toLowerCase());
    account = same ? same.id : `new:${name}`;
  } else if (row.account === 'new') {
    const name = row.accountName.trim();
    if (name === '') return null;
    account = `new:${name}`;
  } else {
    const id = idOf(row.account);
    if (id === null) return null;
    account = id;
  }
  return { bank, account };
}

/** Konten-Schritt: je nicht zugeordneter IBAN ein Bankkonto und ein Buchungskonto wählen. */
export function StatementAccounts({ proposals, ledgerAccounts, onBack, onNext }: {
  proposals: StatementAccountProposal[];
  ledgerAccounts: Account[];
  onBack(): void;
  onNext(choices: AccountChoices): void;
}) {
  const open = proposals.filter((p) => !p.settled);
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(open.map((p) => [p.iban, initialRow(p)])));
  const rowOf = (p: StatementAccountProposal): Row => rows[p.iban] ?? initialRow(p);

  const active = ledgerAccounts.filter((a) => !a.archived);
  const bookingChoices: MenuChoice<string>[] = [
    { value: '', label: t('statements.accounts.choose') },
    ...active.map((a): MenuChoice<string> => ({ value: `id:${a.id}`, label: a.name, icon: 'ledger' })),
    { value: 'new', label: t('import.target.create'), icon: 'plus' },
  ];

  const kindMenu: MenuChoice<BankAccountKind | ''>[] = [
    { value: '', label: t('statements.accounts.kindChoose') },
    ...kindChoices(),
  ];

  function setRow(iban: string, next: Row) {
    setRows((prev) => ({ ...prev, [iban]: next }));
  }

  // Wechsel der Art setzt das Buchungskonto auf den Vorschlag dieser Art, außer es wurde in der Zeile schon von Hand gewählt.
  function pickKind(p: StatementAccountProposal, row: Row, value: BankAccountKind | '') {
    if (value === '' || row.accountManual) {
      setRow(p.iban, { ...row, kind: value });
      return;
    }
    const target = p.accountByKind[value];
    if (typeof target === 'number') setRow(p.iban, { ...row, kind: value, account: `id:${target}` });
    else if (typeof target === 'string') setRow(p.iban, { ...row, kind: value, account: 'new', accountName: target.slice(4) });
    else setRow(p.iban, { ...row, kind: value, account: '' });
  }

  // Wahl eines Excel-Bankkontos ohne IBAN: sein Buchungskonto ist fest, sonst bleibt die Wahl offen.
  function pickBank(p: StatementAccountProposal, row: Row, value: string) {
    const previous = lockedAccountOf(p, row);
    const id = idOf(value);
    const lock = id === null ? null : (p.withoutIban.find((w) => w.id === id)?.accountId ?? null);
    let account = row.account;
    if (lock !== null) account = `id:${lock}`;
    else if (previous !== null) account = '';
    setRow(p.iban, { ...row, bank: value, account });
  }

  const choices = open.map((p) => ({ iban: p.iban, choice: choiceOf(p, rowOf(p), ledgerAccounts) }));
  const missing = choices.some((c) => c.choice === null);
  const banks = choices.flatMap((c) => (c.choice !== null && 'bank' in c.choice && 'bankAccountId' in c.choice.bank ? [c.choice.bank.bankAccountId] : []));
  const duplicate = new Set(banks).size !== banks.length;
  // Mehrere Konten in den Auszügen: einzelne lassen sich auslassen, mindestens eines muss bleiben.
  const canIgnore = proposals.length > 1;
  const allIgnored = open.length === proposals.length && open.length > 0 && open.every((p) => rowOf(p).ignore);

  function submit() {
    const result: AccountChoices = {};
    for (const { iban, choice } of choices) {
      if (choice === null) return;
      result[iban] = choice;
    }
    onNext(result);
  }

  return (
    <div className="statement-accounts-step">
      <header className="step-head">
        <h3>{t('statements.accounts.title')}</h3>
        <p className="import-hint">{t('statements.accounts.hint')}</p>
      </header>
      <ul className="account-cards">
        {open.map((p) => {
          const row = rowOf(p);
          const locked = lockedAccountOf(p, row);
          const bankChoices: MenuChoice<string>[] = [
            { value: 'create', label: t('import.bank.create'), icon: 'plus' },
            ...p.withoutIban.map((w): MenuChoice<string> => ({ value: `id:${w.id}`, label: w.name, icon: 'bank' })),
          ];
          const lockedName = locked === null ? '' : (active.find((a) => a.id === locked)?.name ?? '');
          const kindKey = `balances.kind.${p.kind}` as MessageKey;
          const likeName = bankNameOf(p, row);
          const bookingWithLike: MenuChoice<string>[] = p.bankAccountId === null
            ? [
                bookingChoices[0]!,
                { value: 'like', label: likeName === '' ? t('statements.accounts.likeBank') : t('statements.accounts.likeBankNamed', { name: likeName }), icon: 'bank' },
                ...bookingChoices.slice(1),
              ]
            : bookingChoices;
          return (
            <li key={p.iban} className={row.ignore ? 'account-card ignored' : 'account-card'}>
              <div className="account-card-head">
                <div>
                  <strong>{p.name}</strong>
                  <span className="statement-period"> {p.kind !== null ? `${t(kindKey)} · ` : ''}{p.iban}</span>
                </div>
                {canIgnore && (
                  <Segmented<'take' | 'ignore'>
                    label={t('statements.accounts.mode', { name: p.name })}
                    value={row.ignore ? 'ignore' : 'take'}
                    choices={[
                      { value: 'take', label: t('statements.accounts.take') },
                      { value: 'ignore', label: t('statements.accounts.ignore') },
                    ]}
                    onChange={(value) => setRow(p.iban, { ...row, ignore: value === 'ignore' })}
                  />
                )}
              </div>
              <div className="account-card-body" aria-hidden={row.ignore}>
                <div className="account-card-inner" {...(row.ignore ? ({ inert: '' } as object) : {})}>
                  <div className="account-field">
                    <span className="account-label">{t('statements.accounts.bank')}</span>
                    {p.bankAccountId !== null ? (
                      <span>{p.name}</span>
                    ) : (
                      <div className="import-target">
                        <SelectMenu
                          label={t('statements.accounts.bank')}
                          hideLabel
                          value={row.bank}
                          choices={bankChoices}
                          onChange={(value) => pickBank(p, row, value)}
                        />
                        {row.bank === 'create' && (
                          <>
                            <input
                              type="text"
                              className="cat-input"
                              aria-label={t('import.bank.name')}
                              value={row.bankName}
                              onChange={(event) => setRow(p.iban, { ...row, bankName: event.target.value })}
                            />
                            <SelectMenu
                              label={t('balances.accounts.kind')}
                              hideLabel
                              value={row.kind}
                              choices={kindMenu}
                              onChange={(value) => pickKind(p, row, value)}
                            />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="account-field">
                    <span className="account-label">{t('import.bank.booking')}</span>
                    {locked !== null ? (
                      <span className="statement-period">{t('statements.accounts.locked')}: {lockedName}</span>
                    ) : (
                      <div className="import-target">
                        <SelectMenu
                          label={t('import.bank.booking')}
                          hideLabel
                          value={row.account}
                          choices={bookingWithLike}
                          onChange={(value) => setRow(p.iban, { ...row, account: value, accountManual: true })}
                        />
                        {row.account === 'new' && (
                          <input
                            type="text"
                            className="cat-input"
                            aria-label={t('import.account.name')}
                            value={row.accountName}
                            onChange={(event) => setRow(p.iban, { ...row, accountName: event.target.value })}
                          />
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {duplicate && <p className="statement-rejection" role="alert">{t('statements.accounts.duplicate')}</p>}
      {allIgnored && <p className="statement-rejection" role="alert">{t('statements.accounts.allIgnored')}</p>}
      <div className="statement-actions spread">
        <button type="button" className="btn" onClick={onBack}>{t('import.back')}</button>
        <button type="button" className="btn primary" disabled={missing || duplicate || allIgnored} onClick={submit}>
          {t('import.next')}
        </button>
      </div>
    </div>
  );
}
