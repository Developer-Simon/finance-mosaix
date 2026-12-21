import type { Account, BankAccountKind } from '@mosaix/core';
import type { AccountChoice, LedgerTarget, StatementAccountProposal } from '@mosaix/core/statements';
import { t } from '../i18n';
import type { MenuChoice } from '../ui/SelectMenu';

/** Zustand einer Zeile der Konten-Tabelle je IBAN. */
export interface AccountRow {
  /** '' oder ein Wert aus der Tabelle der Optionen. */
  pick: string;
  /** 'new': Name für Bank- und Buchungskonto. 'more': Name des Bankkontos. */
  name: string;
  /** Nur 'loose': '' | 'ledger:<id>' | 'new'. */
  loose: string;
  /** Nur 'loose' mit 'new': Name des neuen Buchungskontos. */
  looseName: string;
  /** Art eines neuen Bankkontos (Etappe 4). */
  kind: BankAccountKind | null;
  /** Konto von Hand gewählt. */
  touched: boolean;
}

/** Id hinter dem Doppelpunkt, z. B. „ledger:4“ → 4. */
function idIn(value: string): number {
  return Number(value.slice(value.indexOf(':') + 1));
}

/** Name des neuen Bankkontos aus dem Vorschlag, sonst ''. */
function bankNameOf(p: StatementAccountProposal): string {
  return 'create' in p.bank ? p.bank.create.name : '';
}

/** Hat das Buchungskonto ein Bankkonto in banks (auch archiviert)? */
function hasBank(p: StatementAccountProposal, accountId: number): boolean {
  return p.banks.some((b) => b.accountId === accountId);
}

/** Zeilenwerte für ein Buchungskonto aus der Vorauswahl. Nicht angebotene Werte ergeben ''. */
function presetOf(p: StatementAccountProposal, active: Account[], value: LedgerTarget | null): Pick<AccountRow, 'pick' | 'name'> {
  if (value === null) return { pick: '', name: '' };
  if (typeof value === 'string') return { pick: 'new', name: value.slice('new:'.length) };
  if (!active.some((a) => a.id === value)) return { pick: '', name: '' };
  // Ein bekanntes Bankkonto bekommt nur „ledger“, ein neues Bankkonto „more“, wenn das Konto schon eines hat.
  if (p.bankAccountId === null && hasBank(p, value)) return { pick: `more:${value}`, name: bankNameOf(p) };
  return { pick: `ledger:${value}`, name: '' };
}

/** Anzeige eines Excel-Bankkontos ohne IBAN, das schon ein Buchungskonto hat. */
function bankLabel(p: StatementAccountProposal, active: Account[], w: { id: number; name: string; accountId: number | null }): string {
  const account = active.find((a) => a.id === w.accountId);
  const accountName = account?.name ?? w.name;
  const banksOfAccount = p.banks.filter((b) => b.accountId === w.accountId).length;
  if (banksOfAccount === 1) return accountName;
  return t('statements.accounts.bankPair', { bank: w.name, account: accountName });
}

/** Angebote der Auswahl „Konto“ für eine IBAN, in der Reihenfolge: Bankkonten, Buchungskonten, neu. */
export function accountOptions(p: StatementAccountProposal, active: Account[]): MenuChoice<string>[] {
  const options: MenuChoice<string>[] = [];
  if (p.bankAccountId === null) {
    for (const w of p.withoutIban) {
      if (w.accountId === null) {
        options.push({ value: `loose:${w.id}`, label: t('statements.accounts.loose', { name: w.name }) });
      } else {
        options.push({ value: `bank:${w.id}`, label: bankLabel(p, active, w) });
      }
    }
  }
  for (const a of active) {
    if (p.bankAccountId === null && hasBank(p, a.id)) {
      options.push({ value: `more:${a.id}`, label: t('statements.accounts.more', { name: a.name }) });
    } else {
      options.push({ value: `ledger:${a.id}`, label: a.name });
    }
  }
  options.push({ value: 'new', label: t('statements.accounts.new') });
  return options;
}

/** Startzustand der Zeile aus der Vorauswahl des Vorschlags. */
export function initialAccountRow(p: StatementAccountProposal, active: Account[]): AccountRow {
  const preset = presetOf(p, active, p.account);
  return {
    pick: preset.pick,
    name: preset.name !== '' ? preset.name : bankNameOf(p),
    loose: '',
    looseName: '',
    kind: p.kind,
    touched: false,
  };
}

/** Setzt die Art. Ohne Handauswahl folgt die Vorauswahl der Art. */
export function withKind(p: StatementAccountProposal, active: Account[], row: AccountRow, kind: BankAccountKind): AccountRow {
  if (row.touched) return { ...row, kind };
  const preset = presetOf(p, active, p.accountByKind[kind]);
  return { ...row, kind, pick: preset.pick, name: preset.name !== '' ? preset.name : row.name };
}

/** Buchungskonto eines Bankkontos mit IBAN oder der zweiten Auswahl eines unzugeordneten Bankkontos, sonst null. */
function ledgerTargetOf(row: AccountRow): LedgerTarget | null {
  if (row.pick.startsWith('ledger:')) return idIn(row.pick);
  if (row.pick === 'new') return newTarget(row.name);
  return null;
}

/** Neues Buchungskonto mit diesem Namen, sonst null, solange der Name fehlt. */
function newTarget(name: string): LedgerTarget | null {
  const clean = name.trim();
  return clean === '' ? null : `new:${clean}`;
}

/** Ein Name wird eindeutig, wenn er bei Bankkonten oder früheren Zeilen schon vergeben ist. */
function uniqueName(name: string, iban: string, taken: Set<string>): string {
  const unique = taken.has(name.toLowerCase()) ? `${name.slice(0, 55)} ${iban.slice(-4)}` : name;
  taken.add(unique.toLowerCase());
  return unique;
}

/** Zuordnung einer Zeile, null solange etwas fehlt. */
function choiceOf(p: StatementAccountProposal, row: AccountRow, accounts: Account[], taken: Set<string>): AccountChoice | null {
  // Bekanntes Bankkonto: nur das Buchungskonto fehlt.
  if (p.bankAccountId !== null) {
    const account = ledgerTargetOf(row);
    return account === null ? null : { bank: { bankAccountId: p.bankAccountId }, account };
  }
  // Vorhandenes Excel-Bankkonto ohne IBAN mit festem Buchungskonto.
  if (row.pick.startsWith('bank:')) {
    const w = p.withoutIban.find((x) => x.id === idIn(row.pick));
    if (w === undefined || w.accountId === null) return null;
    return { bank: { bankAccountId: w.id }, account: w.accountId };
  }
  // Vorhandenes Excel-Bankkonto ohne IBAN und ohne Buchungskonto.
  if (row.pick.startsWith('loose:')) {
    const bankId = idIn(row.pick);
    let account: LedgerTarget | null = null;
    if (row.loose.startsWith('ledger:')) account = idIn(row.loose);
    else if (row.loose === 'new') account = newTarget(row.looseName);
    return account === null ? null : { bank: { bankAccountId: bankId }, account };
  }
  // Neues Bankkonto: die Art fehlt, solange sie nicht gewählt ist.
  if (row.kind === null) return null;
  if (row.pick.startsWith('ledger:')) {
    const id = idIn(row.pick);
    const name = accounts.find((a) => a.id === id)?.name;
    if (name === undefined) return null;
    return { bank: { create: { name: uniqueName(name, p.iban, taken), kind: row.kind } }, account: id };
  }
  if (row.pick.startsWith('more:')) {
    const name = row.name.trim();
    if (name === '') return null;
    return { bank: { create: { name: uniqueName(name, p.iban, taken), kind: row.kind } }, account: idIn(row.pick) };
  }
  if (row.pick === 'new') {
    const account = newTarget(row.name);
    if (account === null) return null;
    const name = row.name.trim();
    // Der Kontoname in new: bleibt, nur der Bankname wird eindeutig.
    return { bank: { create: { name: uniqueName(name, p.iban, taken), kind: row.kind } }, account };
  }
  return null;
}

/** Zuordnung je IBAN, null solange etwas fehlt. Namen neuer Bankkonten werden in Zeilenreihenfolge eindeutig. */
export function toChoices(
  proposals: StatementAccountProposal[],
  rows: Record<string, AccountRow>,
  accounts: Account[],
): Record<string, AccountChoice | null> {
  const taken = new Set<string>();
  for (const b of proposals.flatMap((p) => p.banks)) taken.add(b.name.toLowerCase());
  const result: Record<string, AccountChoice | null> = {};
  for (const p of proposals) {
    const row = rows[p.iban];
    result[p.iban] = row === undefined ? null : choiceOf(p, row, accounts, taken);
  }
  return result;
}
