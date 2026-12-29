import { useMemo, useState } from 'react';
import type { Account, CategoryKind, CategoryNode } from '@mosaix/core';
import type {
  AccountProposal, AccountTarget, BankTarget, CategoryTarget, DepositProposal, DepositTarget, ImportSession, PositionTarget,
} from '../api/imports';
import { ChoiceEditor, type Choice } from '../ledger/ChoiceEditor';
import { categoryPath } from '../ledger/listModel';
import { t, type MessageKey } from '../i18n';
import { issueText } from './labels';
import {
  BankTargets, followAccountRename, hasBlankBankName, hasDuplicateBank, resolveBankTargets, type BookingOption,
} from './BankTargets';
import {
  DepositTargets, depositTargetOf, hasBlankDepositName, duplicateDepositKind, hasShortDepositSum,
} from './DepositTargets';
import { termsOf, type TermsDraft } from './depositTerms';
import { PositionTargets, duplicatePosition, hasBlankPosition, positionNameProblem } from './PositionTargets';

export interface SheetChoice { selected: boolean; month: string }
/** Vom Nutzer geänderte Zuordnung; nicht geänderte Werte kommen aus dem Vorschlag der Sitzung. */
export interface Mapping {
  sheets: Record<string, SheetChoice>;
  columns: Record<string, CategoryTarget>;
  accounts: Record<string, AccountTarget>;
  bankAccounts: Record<string, BankTarget>;
  deposits: Record<string, DepositTarget>;
  /** Ziele der Excel-Depot-Positionen, Positionsschlüssel → Ziel. */
  positions: Record<string, PositionTarget>;
  /** Eingaben der Vertragsfelder neuer Festgelder. */
  terms: Record<string, TermsDraft>;
}
/** Vorgaben der Vertragsfelder: erster Excel-Stand, Beginn am Ersten seines Monats. */
export function termsDefaults(session: ImportSession, mapping: Mapping, proposal: DepositProposal): { cents: number; start: string } {
  const sheet = session.sheets.find((s) => s.name === proposal.sheet);
  const month = sheet ? parseMonthInput(sheetChoice(mapping, sheet).month) : null;
  return { cents: proposal.cents, start: month === null ? '' : `${month}-01` };
}
export interface AccountRow { key: string; name: string | null; target: AccountTarget }

type SheetInfo = ImportSession['sheets'][number];

const KINDS: readonly CategoryKind[] = ['income', 'expense', 'saving', 'transfer'];

const KIND_LABEL: Record<CategoryKind, MessageKey> = {
  income: 'cats.kind.income',
  expense: 'cats.kind.expense',
  saving: 'cats.kind.saving',
  transfer: 'cats.kind.transfer',
};

const SOURCE_LABEL: Record<ImportSession['columns'][number]['source'], MessageKey> = {
  saved: 'import.source.saved',
  name: 'import.source.name',
  new: 'import.source.new',
};

/** Fehler verhindern den Import der Zeile; alle anderen Hinweise sind Warnungen. */
const ERROR_CODES: ReadonlySet<string> = new Set(['formula_no_value', 'not_a_number']);

/** „2026-06“ zu „06.2026“ für das Eingabefeld. */
export function toMonthInput(month: string): string {
  const [year, mon] = month.split('-');
  return `${mon}.${year}`;
}

/** „06.2026“ zu „2026-06“; ungültige Eingaben ergeben null. */
export function parseMonthInput(input: string): string | null {
  const match = /^(\d{2})\.(\d{4})$/.exec(input.trim());
  if (!match) return null;
  const month = Number(match[1]);
  if (month < 1 || month > 12) return null;
  return `${match[2]}-${match[1]}`;
}

export function defaultSheet(sheet: SheetInfo): SheetChoice {
  return { selected: !sheet.hidden && sheet.month !== null, month: sheet.month ? toMonthInput(sheet.month) : '' };
}

export function sheetChoice(mapping: Mapping, sheet: SheetInfo): SheetChoice {
  return mapping.sheets[sheet.name] ?? defaultSheet(sheet);
}

export function columnTarget(mapping: Mapping, proposal: ImportSession['columns'][number]): CategoryTarget {
  return mapping.columns[proposal.label] ?? proposal.target;
}

export function accountTarget(mapping: Mapping, row: AccountRow): AccountTarget {
  return mapping.accounts[row.key] ?? row.target;
}

/** Buchungskonten für die Karte Bankkonten: „Ohne Zuordnung“, bestehende Konten und anzulegende aus der Karte Konten. */
export function bookingOptions(accounts: Account[], rows: AccountRow[], mapping: Mapping): BookingOption[] {
  // Zwei Zeilen dürfen dasselbe neue Konto meinen: es steht nur einmal zur Wahl.
  const seen = new Set<string>();
  const created = rows.flatMap((row): BookingOption[] => {
    const target = accountTarget(mapping, row);
    if (!('create' in target)) return [];
    const { name } = target.create;
    const key = name.trim().toLowerCase();
    if (key === '' || seen.has(key)) return [];
    seen.add(key);
    return [{ value: `new:${name}`, label: `${name} ${t('import.bank.willCreate')}` }];
  });
  return [
    { value: '', label: t('import.bank.noAccount') },
    ...accounts.filter((a) => !a.archived).map((a) => ({ value: `id:${a.id}`, label: a.name })),
    ...created,
  ];
}

/** Zeilen der Kontenkarte; „Ohne Konto“ steht immer da, mit dem ersten aktiven Konto als Vorgabe. */
export function accountRows(proposals: AccountProposal[], accounts: Account[]): AccountRow[] {
  const rows: AccountRow[] = proposals.map((p) => ({ key: p.name ?? '', name: p.name, target: p.target }));
  const fallback = accounts.find((a) => !a.archived);
  if (!rows.some((r) => r.key === '') && fallback) {
    rows.push({ key: '', name: null, target: { accountId: fallback.id } });
  }
  return rows;
}

/** Auswahl für den Kategorie-Editor: je Unterkategorie ein Eintrag, Hauptkategorien ohne Unterkategorien. */
export function categoryChoices(categories: CategoryNode[]): Choice[] {
  return categories.flatMap((top) =>
    top.children.length === 0
      ? [{ id: top.id, label: top.name }]
      : top.children.map((child) => ({ id: child.id, label: categoryPath(child.id, categories) })),
  );
}

function targetText(target: CategoryTarget, choices: Choice[]): string {
  if ('skip' in target) return t('import.target.skip');
  if ('create' in target) return `${t('import.target.create')} ${t(KIND_LABEL[target.create.kind])}`;
  return choices.find((c) => c.id === target.categoryId)?.label ?? '';
}

/** Ein Eintrag aus dem Kategorie-Editor in ein Ziel; Sonderzeilen haben keine id. */
function pickedColumn(
  choice: Choice,
  proposal: { main: string; sub: string },
  current: CategoryTarget,
): CategoryTarget {
  if (choice.id !== null) return { categoryId: choice.id };
  if (choice.label === t('import.target.skip')) return { skip: true };
  const kind = 'create' in current ? current.create.kind : 'expense';
  return { create: { main: proposal.main, sub: proposal.sub, kind } };
}

function ColumnTarget({ target, choices, proposal, onPick }: {
  target: CategoryTarget;
  choices: Choice[];
  proposal: { main: string; sub: string };
  onPick(target: CategoryTarget): void;
}) {
  const [open, setOpen] = useState(false);
  const specials: Choice[] = [
    { id: null, label: t('import.target.create') },
    { id: null, label: t('import.target.skip') },
  ];
  return (
    <div className="import-target">
      <button type="button" className="btn" onClick={() => setOpen((o) => !o)}>
        {targetText(target, choices)}
      </button>
      {'create' in target && (
        <select
          aria-label={t('cats.kind')}
          value={target.create.kind}
          onChange={(event) => onPick({ create: { ...target.create, kind: event.target.value as CategoryKind } })}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>{t(KIND_LABEL[kind])}</option>
          ))}
        </select>
      )}
      {open && (
        <ChoiceEditor
          choices={[...choices, ...specials]}
          initial=""
          onPick={(choice) => {
            setOpen(false);
            onPick(pickedColumn(choice, proposal, target));
          }}
          onCancel={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function AccountTargetPicker({ row, target, accounts, onPick }: {
  row: AccountRow;
  target: AccountTarget;
  accounts: Account[];
  onPick(target: AccountTarget): void;
}) {
  const [open, setOpen] = useState(false);
  const choices: Choice[] = accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, label: a.name }));
  const specials: Choice[] = row.name === null ? [] : [{ id: null, label: t('import.account.create') }];
  const label = 'create' in target
    ? `${t('import.account.create')}: ${target.create.name}`
    : (accounts.find((a) => a.id === target.accountId)?.name ?? '');
  return (
    <div className="import-target">
      <button type="button" className="btn" onClick={() => setOpen((o) => !o)}>{label}</button>
      {'create' in target && (
        <input
          type="text"
          className="cat-input"
          aria-label={t('import.account.name')}
          value={target.create.name}
          onChange={(event) => onPick({ create: { name: event.target.value } })}
        />
      )}
      {open && (
        <ChoiceEditor
          choices={[...choices, ...specials]}
          initial=""
          onPick={(choice) => {
            setOpen(false);
            onPick(choice.id !== null ? { accountId: choice.id } : { create: { name: row.name ?? '' } });
          }}
          onCancel={() => setOpen(false)}
        />
      )}
    </div>
  );
}

export interface MappingStepProps {
  session: ImportSession;
  mapping: Mapping;
  onMapping(next: Mapping): void;
  categories: CategoryNode[];
  accounts: Account[];
  accountRows: AccountRow[];
  busy: boolean;
  error: string | null;
  onBack(): void;
  onNext(): void;
}

export function MappingStep({
  session, mapping, onMapping, categories, accounts, accountRows: rows, busy, error, onBack, onNext,
}: MappingStepProps) {
  const choices = useMemo(() => categoryChoices(categories), [categories]);
  const selected = session.sheets.filter((sheet) => sheetChoice(mapping, sheet).selected);
  const booking = bookingOptions(accounts, rows, mapping);
  const bankTargets = resolveBankTargets(session.bankAccounts, mapping.bankAccounts, booking);
  const bankValues = Object.values(bankTargets);
  const depositValues = session.deposits.map((p) => depositTargetOf(p, mapping.deposits));
  const canNext = !busy
    && selected.length > 0
    && selected.every((sheet) => parseMonthInput(sheetChoice(mapping, sheet).month) !== null)
    && rows.every((row) => {
      const target = accountTarget(mapping, row);
      return !('create' in target) || target.create.name.trim() !== '';
    })
    && !hasBlankBankName(bankValues)
    && !hasDuplicateBank(bankValues)
    && !hasBlankDepositName(depositValues)
    && duplicateDepositKind(depositValues) === null
    && !hasShortDepositSum(depositValues)
    && !hasBlankPosition(session.positions, mapping.positions)
    && !duplicatePosition(session.positions, mapping.positions)
    && positionNameProblem(session.positions, mapping.positions, session.securityOptions, session.depotOptions) === null
    && !session.deposits.some((p) => 'create' in depositTargetOf(p, mapping.deposits)
      && termsOf(mapping.terms[p.name], termsDefaults(session, mapping, p)) === 'invalid');

  const setSheet = (sheet: SheetInfo, patch: Partial<SheetChoice>) =>
    onMapping({ ...mapping, sheets: { ...mapping.sheets, [sheet.name]: { ...sheetChoice(mapping, sheet), ...patch } } });

  /** Ändert ein Kontoziel und zieht Bankkonten nach, die auf ein umbenanntes anzulegendes Konto zeigen. */
  const pickAccount = (row: AccountRow, target: AccountTarget) => {
    const current = accountTarget(mapping, row);
    onMapping({
      ...mapping,
      accounts: { ...mapping.accounts, [row.key]: target },
      bankAccounts: followAccountRename(mapping.bankAccounts, 'create' in current ? current.create.name : null, target),
    });
  };

  return (
    <div className="import-step">
      <section className="import-card">
        <h2>{t('import.sheets')}</h2>
        <table className="import-table">
          <tbody>
            {session.sheets.map((sheet) => {
              const choice = sheetChoice(mapping, sheet);
              const errors = sheet.issues.filter((i) => ERROR_CODES.has(i.code));
              const warnings = sheet.issues.filter((i) => !ERROR_CODES.has(i.code));
              return [
                <tr key={sheet.name}>
                  <td>
                    <input
                      type="checkbox"
                      className="checkbox"
                      aria-label={sheet.name}
                      checked={choice.selected}
                      onChange={(event) => setSheet(sheet, { selected: event.target.checked })}
                    />
                  </td>
                  <td>{sheet.name}</td>
                  <td>
                    <input
                      type="text"
                      aria-label={t('import.month')}
                      placeholder="MM.JJJJ"
                      value={choice.month}
                      onChange={(event) => setSheet(sheet, { month: event.target.value })}
                    />
                  </td>
                  <td>{t('import.rows', { n: sheet.rows })}</td>
                </tr>,
                errors.length + warnings.length > 0 && (
                  <tr key={`${sheet.name}-issues`}>
                    <td />
                    <td colSpan={3}>
                      {errors.length > 0 && (
                        <ul className="import-errors">
                          {errors.map((issue, index) => (
                            <li key={index}><span>{issueText(issue, null)}</span></li>
                          ))}
                        </ul>
                      )}
                      {warnings.length > 0 && (
                        <details className="import-hints">
                          <summary>{t('import.hints', { n: warnings.length })}</summary>
                          <ul>
                            {warnings.map((issue, index) => (
                              <li key={index}>{issueText(issue, null)}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </td>
                  </tr>
                ),
              ];
            })}
            {session.skipped.map((skipped) => (
              <tr key={`skipped-${skipped.name}`} className="import-skipped">
                <td />
                <td>{skipped.name}</td>
                <td colSpan={2}>{t(`import.skipped.${skipped.reason}` as MessageKey)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="import-card">
        <h2>{t('import.columns')}</h2>
        <table className="import-table">
          <thead>
            <tr>
              <th>{t('import.column.excel')}</th>
              <th>{t('import.column.letters')}</th>
              <th>{t('import.target.label')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {session.columns.map((proposal) => (
              <tr key={proposal.label}>
                <td>{proposal.main ? `${proposal.main} / ${proposal.sub}` : proposal.sub}</td>
                <td>{proposal.letters.join(', ')}</td>
                <td>
                  <ColumnTarget
                    target={columnTarget(mapping, proposal)}
                    choices={choices}
                    proposal={proposal}
                    onPick={(target) => onMapping({ ...mapping, columns: { ...mapping.columns, [proposal.label]: target } })}
                  />
                </td>
                <td>
                  <span className={`import-source ${proposal.source}`}>{t(SOURCE_LABEL[proposal.source])}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="import-card">
        <h2>{t('import.accounts')}</h2>
        <table className="import-table">
          <thead>
            <tr>
              <th>{t('import.account.excel')}</th>
              <th>{t('import.target.label')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key || 'none'}>
                <td>{row.name ?? t('import.noAccount')}</td>
                <td>
                  <AccountTargetPicker
                    row={row}
                    target={accountTarget(mapping, row)}
                    accounts={accounts}
                    onPick={(target) => pickAccount(row, target)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {session.bankAccounts.length > 0 && (
        <section className="import-card">
          <h2>{t('import.bankAccounts')}</h2>
          <BankTargets
            proposals={session.bankAccounts}
            targets={bankTargets}
            chosen={mapping.bankAccounts}
            bookingOptions={booking}
            onPick={(name, target) => onMapping({ ...mapping, bankAccounts: { ...mapping.bankAccounts, [name]: target } })}
          />
        </section>
      )}

      {session.deposits.length > 0 && (
        <section className="import-card">
          <h2>{t('import.deposits')}</h2>
          <DepositTargets
            proposals={session.deposits}
            chosen={mapping.deposits}
            options={session.depositOptions}
            savingsOptions={session.savingsOptions}
            onPick={(name, target) => onMapping({ ...mapping, deposits: { ...mapping.deposits, [name]: target } })}
            drafts={mapping.terms}
            defaultsOf={(proposal) => termsDefaults(session, mapping, proposal)}
            onTerms={(name, draft) => onMapping({ ...mapping, terms: { ...mapping.terms, [name]: draft } })}
          />
        </section>
      )}

      {session.positions.length > 0 && (
        <section className="import-card">
          <h2>{t('import.positions')}</h2>
          <PositionTargets
            proposals={session.positions}
            chosen={mapping.positions}
            securities={session.securityOptions}
            depots={session.depotOptions}
            onPick={(key, target) => onMapping({ ...mapping, positions: { ...mapping.positions, [key]: target } })}
          />
        </section>
      )}

      {error && <p className="import-error" role="alert">{error}</p>}
      <div className="import-actions">
        <button type="button" className="btn" onClick={onBack}>{t('import.back')}</button>
        <button type="button" className="btn primary" disabled={!canNext} onClick={onNext}>{t('import.next')}</button>
      </div>
    </div>
  );
}
