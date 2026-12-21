import type { AccountTarget, BankProposal, BankTarget } from '../api/imports';
import { t } from '../i18n';

/** Auswahl einer Buchungskonto-Zeile: „none“ ohne Konto, sonst Wert wie „id:3“ oder „new:Sparkonto“. */
export interface BookingOption { value: string; label: string }

type BankKind = 'existing' | 'create' | 'skip';

/** Zieltyp eines Bankkontos; „existing“ gibt es nur, wenn die Sitzung einen Treffer vorschlägt. */
function kindOf(target: BankTarget): BankKind {
  if ('skip' in target) return 'skip';
  if ('create' in target) return 'create';
  return 'existing';
}

/** Aufgelöste Ziele je Excel-Kontoname: gewählte Zuordnung oder Vorschlag der Sitzung. */
export function resolveBankTargets(
  proposals: BankProposal[], chosen: Record<string, BankTarget>,
): Record<string, BankTarget> {
  return Object.fromEntries(proposals.map((p) => [p.name, chosen[p.name] ?? p.target]));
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
  bookingOptions: BookingOption[];
  onPick(name: string, target: BankTarget): void;
}

export function BankTargets({ proposals, targets, bookingOptions, onPick }: BankTargetsProps) {
  const duplicate = hasDuplicateBank(Object.values(targets));
  return (
    <>
      <table className="import-table">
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
            return (
              <tr key={proposal.name}>
                <td>{proposal.name}</td>
                <td>
                  <div className="import-target">
                    <select
                      aria-label={t('import.target.label')}
                      value={kind}
                      onChange={(event) => {
                        const next = event.target.value as BankKind;
                        if (next === 'existing') onPick(proposal.name, proposal.target);
                        else if (next === 'skip') onPick(proposal.name, { skip: true });
                        else onPick(proposal.name, { create: { name: proposal.name.trim(), account: null } });
                      }}
                    >
                      {canExisting && <option value="existing">{t('import.bank.existing')}</option>}
                      <option value="create">{t('import.bank.create')}</option>
                      <option value="skip">{t('import.bank.skip')}</option>
                    </select>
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
                    <select
                      aria-label={t('import.bank.booking')}
                      value={valueOfAccount(target.create.account)}
                      onChange={(event) =>
                        onPick(proposal.name, { create: { ...target.create, account: accountOfValue(event.target.value) } })}
                    >
                      {bookingOptions.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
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
