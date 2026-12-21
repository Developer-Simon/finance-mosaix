import type { AccountTarget, BankProposal, BankTarget } from '../api/imports';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';

/** Auswahl einer Buchungskonto-Zeile: „none“ ohne Konto, sonst Wert wie „id:3“ oder „new:Sparkonto“. */
export interface BookingOption { value: string; label: string }

type BankKind = 'existing' | 'create' | 'skip';

/** Zieltyp eines Bankkontos; „existing“ gibt es nur, wenn die Sitzung einen Treffer vorschlägt. */
function kindOf(target: BankTarget): BankKind {
  if ('skip' in target) return 'skip';
  if ('create' in target) return 'create';
  return 'existing';
}

// Übliche Kürzel in Excel-Tabellen; gelten nur als ganzes Wort.
const SHORT_NAMES: Record<string, string> = { tr: 'trade republic', sc: 'scalable capital' };

/**
 * Kleinschreibung ohne Akzente und Satzzeichen, damit „Giro-Konto“ und „giro konto“ gleich sind.
 * „TradeRepublic“ wird an der Binnengroßschreibung getrennt, Kürzel wie „TR“ werden ausgeschrieben.
 */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ')
    .toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== '')
    .map((w) => SHORT_NAMES[w] ?? w)
    .join(' ');
}

/** Name hinter einer Buchungskonto-Auswahl: bei „new:X“ der Name X, sonst die Beschriftung. */
function optionName(option: BookingOption): string {
  return option.value.startsWith('new:') ? option.value.slice(4) : option.label;
}

/** Ähnlichkeit zweier Namen: 4 wörtlich gleich, 3 gleich nach Angleichung, 2 einer enthält den anderen, 1 gemeinsames Wort ab vier Zeichen, sonst 0. */
function similarity(a: string, b: string): number {
  const x = fold(a);
  const y = fold(b);
  if (x === '' || y === '') return 0;
  // Ohne Leerzeichen verglichen, damit die Schreibweise in einem oder zwei Wörtern keine Rolle spielt.
  const [p, q] = [x.replaceAll(' ', ''), y.replaceAll(' ', '')];
  if (p === q) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 4 : 3;
  if (Math.min(p.length, q.length) >= 3 && (p.includes(q) || q.includes(p))) return 2;
  const words = new Set(x.split(' ').filter((w) => w.length >= 4));
  return y.split(' ').some((w) => words.has(w)) ? 1 : 0;
}

/**
 * Buchungskonto, das zu einem Bankkonto passt: das Konto mit der höchsten Ähnlichkeit des Namens.
 * Bei Gleichstand oder ohne Treffer gibt es keinen Vorschlag („none“ bleibt Sache der Auswahl).
 */
export function autoBookingAccount(bankName: string, options: BookingOption[]): string | null {
  let best = 0;
  let pick: string | null = null;
  let tie = false;
  for (const option of options) {
    if (option.value === '') continue;
    const score = similarity(bankName, optionName(option));
    if (score === 0 || score < best) continue;
    tie = score === best;
    best = score;
    pick = option.value;
  }
  return tie ? null : pick;
}

/**
 * Aufgelöste Ziele je Excel-Kontoname: gewählte Zuordnung oder Vorschlag der Sitzung.
 * Ein vorgeschlagenes neues Bankkonto ohne Buchungskonto bekommt, wenn `options` passt, das ähnlichste Konto.
 */
export function resolveBankTargets(
  proposals: BankProposal[], chosen: Record<string, BankTarget>, options: BookingOption[] = [],
): Record<string, BankTarget> {
  return Object.fromEntries(proposals.map((p) => {
    const picked = chosen[p.name];
    if (picked) return [p.name, picked];
    if ('create' in p.target && p.target.create.account === null) {
      const match = autoBookingAccount(p.target.create.name, options);
      if (match !== null) return [p.name, { create: { ...p.target.create, account: accountOfValue(match) } }];
    }
    return [p.name, p.target];
  }));
}

/** Zwei Einträge mit demselben Bankkonto (Id oder gleicher neuer Name) blockieren den nächsten Schritt. */
export function hasDuplicateBank(targets: BankTarget[]): boolean {
  const seen = new Set<string>();
  for (const target of targets) {
    if ('skip' in target) continue;
    const key = 'bankAccountId' in target
      ? `id:${target.bankAccountId}`
      : `name:${target.create.name.trim().toLowerCase()}`;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

/** Ein neues Bankkonto braucht einen Namen. */
export function hasBlankBankName(targets: BankTarget[]): boolean {
  return targets.some((target) => 'create' in target && target.create.name.trim() === '');
}

/**
 * Folgt einer Umbenennung oder Umstellung eines anzulegenden Buchungskontos:
 * zeigt ein Bankkonto auf „new:<alter Name>“, zeigt es danach auf den neuen Namen bzw. die Id.
 */
export function followAccountRename(
  bankAccounts: Record<string, BankTarget>, oldName: string | null, next: AccountTarget,
): Record<string, BankTarget> {
  if (oldName === null) return bankAccounts;
  const ref = `new:${oldName}`;
  const account = 'create' in next ? `new:${next.create.name}` : next.accountId;
  return Object.fromEntries(Object.entries(bankAccounts).map(([name, target]) => {
    if ('create' in target && target.create.account === ref) {
      return [name, { create: { ...target.create, account } }];
    }
    return [name, target];
  }));
}

/** Buchungskonto-Wert aus der Auswahl in die Form des Servers. */
function accountOfValue(value: string): number | `new:${string}` | null {
  if (value === '') return null;
  if (value.startsWith('id:')) return Number(value.slice(3));
  return `new:${value.slice(4)}` as `new:${string}`;
}

function valueOfAccount(account: number | `new:${string}` | null): string {
  if (account === null) return '';
  return typeof account === 'number' ? `id:${account}` : account;
}

export interface BankTargetsProps {
  proposals: BankProposal[];
  targets: Record<string, BankTarget>;
  /** Vom Nutzer gewählte Ziele; alles andere in `targets` ist ein Vorschlag. */
  chosen: Record<string, BankTarget>;
  bookingOptions: BookingOption[];
  onPick(name: string, target: BankTarget): void;
}

const KIND_ICON = { existing: 'link', create: 'plus', skip: 'ban' } as const;

function bookingIcon(value: string): 'ban' | 'ledger' | 'plus' {
  if (value === '') return 'ban';
  return value.startsWith('new:') ? 'plus' : 'ledger';
}

export function BankTargets({ proposals, targets, chosen, bookingOptions, onPick }: BankTargetsProps) {
  const duplicate = hasDuplicateBank(Object.values(targets));
  const bookingChoices: MenuChoice<string>[] = bookingOptions.map((o) => ({ value: o.value, label: o.label, icon: bookingIcon(o.value) }));
  return (
    <>
      <table className="import-table bank-table">
        <thead>
          <tr>
            <th>{t('import.bank.excel')}</th>
            <th>{t('import.target.label')}</th>
            <th>{t('import.bank.booking')}</th>
          </tr>
        </thead>
        <tbody>
          {proposals.map((proposal) => {
            const target = targets[proposal.name] ?? proposal.target;
            const kind = kindOf(target);
            const canExisting = 'bankAccountId' in proposal.target;
            const suggested = 'create' in target && target.create.account !== null && chosen[proposal.name] === undefined;
            const kindChoices: MenuChoice<BankKind>[] = [
              ...(canExisting ? [{ value: 'existing' as const, label: t('import.bank.existing'), icon: KIND_ICON.existing }] : []),
              { value: 'create', label: t('import.bank.create'), icon: KIND_ICON.create },
              { value: 'skip', label: t('import.bank.skip'), icon: KIND_ICON.skip },
            ];
            return (
              <tr key={proposal.name} className={kind === 'skip' ? 'bank-skipped' : undefined}>
                <td className="bank-excel"><Icon name="bank" className="bank-glyph" />{proposal.name}</td>
                <td>
                  <div className="import-target">
                    <SelectMenu
                      label={t('import.target.label')}
                      hideLabel
                      value={kind}
                      choices={kindChoices}
                      onChange={(next) => {
                        if (next === 'existing') onPick(proposal.name, proposal.target);
                        else if (next === 'skip') onPick(proposal.name, { skip: true });
                        else {
                          const name = proposal.name.trim();
                          const match = autoBookingAccount(name, bookingOptions);
                          onPick(proposal.name, { create: { name, account: match === null ? null : accountOfValue(match) } });
                        }
                      }}
                    />
                    {'create' in target && (
                      <input
                        type="text"
                        className="cat-input"
                        aria-label={t('import.bank.name')}
                        value={target.create.name}
                        onChange={(event) =>
                          onPick(proposal.name, { create: { ...target.create, name: event.target.value } })}
                      />
                    )}
                  </div>
                </td>
                <td>
                  {'create' in target ? (
                    <div className="bank-booking">
                      <SelectMenu
                        label={t('import.bank.booking')}
                        hideLabel
                        value={valueOfAccount(target.create.account)}
                        choices={bookingChoices}
                        onChange={(value) =>
                          onPick(proposal.name, { create: { ...target.create, account: accountOfValue(value) } })}
                      />
                      {suggested && (
                        <span className="bank-auto" title={t('import.bank.autoHint')}>
                          <Icon name="sparkle" />{t('import.bank.auto')}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="import-bank-none">–</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {duplicate && <p className="import-error" role="alert">{t('import.bank.duplicate')}</p>}
    </>
  );
}
