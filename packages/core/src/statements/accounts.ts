import type { Db } from '../db/database';
import { DuplicateNameError, NotFoundError, UnresolvedConflictsError } from '../errors';
import { listBankAccounts, type BankAccountKind } from '../balances/bankAccounts.ts';
import { listAccounts, normalizeName } from '../ledger/accounts.ts';
import type { ParsedStatement, StatementAccount } from './types.ts';

export interface StatementFile { fileName: string; data: Uint8Array; sha256: string; statement: ParsedStatement }
// Buchungskonto: vorhandene Konto-ID oder ein neues Konto mit diesem Namen.
export type LedgerTarget = number | `new:${string}`;
// Neues Bankkonto: die Art kommt aus der Auswahl, nicht aus dem Auszug. Ohne Art gibt es keine Anlage.
export interface AccountChoice { bank: { bankAccountId: number } | { create: { name: string; kind: BankAccountKind | null } }; account: LedgerTarget }
export interface StatementAccountProposal {
  iban: string;
  name: string;
  institution: string;
  kind: BankAccountKind | null;                       // null = im Auszug nicht erkennbar, Buchungskonto offen
  accountByKind: Record<BankAccountKind, LedgerTarget | null>; // Vorschlag je Art
  bankAccountId: number | null;                       // bekannt über IBAN
  bank: AccountChoice['bank'];
  account: LedgerTarget | null;                       // null = Auswahl nötig
  withoutIban: { id: number; name: string; accountId: number | null }[];
  banks: { name: string; accountId: number | null }[]; // alle Bankkonten, auch archivierte
  settled: boolean;                                  // bekannt und zugeordnet
}
/** Das Konto mit dieser IBAN wird nicht übernommen (z. B. ein Tagesgeldkonto im selben Auszug). */
export interface AccountIgnore { ignore: true }
// Schlüssel ist die IBAN. Settled Konten brauchen keinen Eintrag.
export type AccountChoices = Record<string, AccountChoice | AccountIgnore>;
export type ResolvedChoices = Record<string, AccountChoice>;

/** Entfernt ignorierte Konten aus den Auszügen (Dateien ohne Rest entfallen) und aus der Auswahl. */
export function dropIgnored(files: StatementFile[], choices: AccountChoices): { files: StatementFile[]; choices: ResolvedChoices } {
  const ignored = new Set(Object.entries(choices).filter(([, c]) => 'ignore' in c).map(([iban]) => iban));
  const kept: ResolvedChoices = {};
  for (const [iban, choice] of Object.entries(choices)) if (!('ignore' in choice)) kept[iban] = choice;
  if (ignored.size === 0) return { files, choices: kept };
  const rest = files
    .map((file) => ({ ...file, statement: { ...file.statement, accounts: file.statement.accounts.filter((a) => !ignored.has(a.iban)) } }))
    .filter((file) => file.statement.accounts.length > 0);
  return { files: rest, choices: kept };
}

// Auszugskonten in der Reihenfolge von from, bei Gleichstand nach IBAN.
function accountsInOrder(files: StatementFile[]): StatementAccount[] {
  return files
    .flatMap((file) => file.statement.accounts)
    .sort((a, b) => (a.from === b.from ? a.iban.localeCompare(b.iban) : a.from.localeCompare(b.from)));
}

/** Schlägt zu jeder IBAN der Auszüge ein Bankkonto und ein Buchungskonto vor. */
export function proposeStatementAccounts(db: Db, files: StatementFile[]): StatementAccountProposal[] {
  const banks = listBankAccounts(db);
  const ledger = listAccounts(db);
  const withoutIban = banks
    .filter((b) => !b.archived && b.iban === null)
    .map((b) => ({ id: b.id, name: b.name, accountId: b.accountId }));
  const bankList = banks.map((b) => ({ name: b.name, accountId: b.accountId }));
  const taken = new Set(banks.map((b) => b.name.toLowerCase()));
  const active = ledger.filter((a) => !a.archived);
  const only = active.length === 1 ? active[0] : undefined;
  const tagesgeld = ledger.find((a) => a.name.toLowerCase() === 'tagesgeld');
  // Buchungskonten, die schon ein aktives Bankkonto ohne IBAN haben: dort wird nichts vorbelegt.
  const blocked = new Set(withoutIban.flatMap((b) => (b.accountId === null ? [] : [b.accountId])));
  const free = (target: LedgerTarget | null): LedgerTarget | null =>
    typeof target === 'number' && blocked.has(target) ? null : target;
  // Vorschlag je Art: Tagesgeld für savings, sonst das einzige aktive Buchungskonto.
  const suggestionFor = (kind: BankAccountKind): LedgerTarget | null => {
    if (kind === 'savings') return tagesgeld ? tagesgeld.id : 'new:Tagesgeld';
    if (only !== undefined) return only.id;
    return active.length === 0 ? 'new:Bank' : null;
  };
  const rawByKind: Record<BankAccountKind, LedgerTarget | null> = {
    giro: suggestionFor('giro'),
    savings: suggestionFor('savings'),
    broker_cash: suggestionFor('broker_cash'),
  };
  const accountByKind: Record<BankAccountKind, LedgerTarget | null> = {
    giro: free(rawByKind.giro),
    savings: free(rawByKind.savings),
    broker_cash: free(rawByKind.broker_cash),
  };
  const seen = new Set<string>();
  const proposals: StatementAccountProposal[] = [];

  for (const acc of accountsInOrder(files)) {
    if (seen.has(acc.iban)) continue;
    seen.add(acc.iban);
    const known = banks.find((b) => b.iban === acc.iban) ?? null;
    let bank: AccountChoice['bank'];
    if (known) {
      bank = { bankAccountId: known.id };
    } else {
      // Bei Namensgleichheit wird die IBAN-Endung angehängt.
      let name = `${acc.institution} ${acc.name}`;
      if (taken.has(name.toLowerCase())) name = `${name} ${acc.iban.slice(-4)}`;
      taken.add(name.toLowerCase());
      bank = { create: { name, kind: acc.kind } };
    }
    const kind = known?.kind ?? acc.kind;
    const assigned = known?.accountId ?? null;
    // Zugeordnetes Konto gewinnt; sonst der Vorschlag der erkannten Art, bei offener Art nichts.
    // Ein bekanntes Bankkonto legt nichts neu an, für es gilt die Sperre nicht.
    const byKind = known ? rawByKind : accountByKind;
    const suggestion: LedgerTarget | null = assigned !== null ? assigned : (kind === null ? null : byKind[kind]);
    proposals.push({
      iban: acc.iban,
      name: acc.name,
      institution: acc.institution,
      kind,
      accountByKind,
      bankAccountId: known?.id ?? null,
      bank,
      account: suggestion,
      withoutIban,
      banks: bankList,
      settled: known !== null && assigned !== null,
    });
  }
  return proposals;
}

/** Prüft die Auswahl gegen die Vorschläge. Fehlt eine nötige Auswahl, gibt es UnresolvedConflictsError. */
export function assertAccountChoices(db: Db, files: StatementFile[], choices: ResolvedChoices): void {
  const proposals = proposeStatementAccounts(db, files);
  const banks = listBankAccounts(db);
  const ledger = listAccounts(db);
  const ledgerIds = new Set(ledger.map((a) => a.id));
  // Jedes Bankkonto gehört höchstens einer IBAN.
  const owners = new Map<string, string>();
  const claim = (key: string, iban: string): void => {
    const owner = owners.get(key);
    if (owner !== undefined && owner !== iban) throw new DuplicateNameError('A bank account can only take one IBAN.');
    owners.set(key, iban);
  };

  for (const p of proposals) {
    if (p.settled) {
      claim(`id:${p.bankAccountId}`, p.iban);
      continue;
    }
    const choice = choices[p.iban];
    if (choice === undefined) throw new UnresolvedConflictsError();

    if ('bankAccountId' in choice.bank) {
      const chosenId = choice.bank.bankAccountId;
      const bank = banks.find((b) => b.id === chosenId);
      if (!bank) throw new NotFoundError('The bank account was not found.');
      if (bank.iban !== null && bank.iban !== p.iban) {
        throw new DuplicateNameError('The bank account has another IBAN.');
      }
      claim(`id:${bank.id}`, p.iban);
    } else {
      if ((choice.bank.create.kind ?? null) === null) {
        throw new UnresolvedConflictsError('Für das neue Bankkonto fehlt die Art.');
      }
      const name = normalizeName(choice.bank.create.name);
      if (banks.some((b) => b.name.toLowerCase() === name.toLowerCase())) {
        throw new DuplicateNameError('A bank account with this name already exists.');
      }
      claim(`name:${name.toLowerCase()}`, p.iban);
    }

    if (typeof choice.account === 'number') {
      if (!ledgerIds.has(choice.account)) throw new NotFoundError('The account was not found.');
    } else {
      const name = normalizeName(choice.account.slice('new:'.length));
      if (ledger.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        throw new DuplicateNameError('An account with this name already exists.');
      }
    }
  }
}
