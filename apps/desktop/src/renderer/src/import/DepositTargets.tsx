import type { DepositProposal, DepositTarget } from '../api/imports';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';

/** Vorhandenes Festgeld für die Auswahl. */
export interface DepositOption { id: number; name: string }

/** Gewähltes Ziel eines Excel-Festgelds oder, ohne Wahl, der Vorschlag der Sitzung. */
export function depositTargetOf(proposal: DepositProposal, chosen: Record<string, DepositTarget>): DepositTarget {
  return chosen[proposal.name] ?? proposal.target;
}

/** Auswahlwert: „id:4“ für ein vorhandenes Festgeld, sonst „new“ oder „skip“. */
function valueOf(target: DepositTarget): string {
  if ('skip' in target) return 'skip';
  if ('create' in target) return 'new';
  return `id:${target.depositId}`;
}

/** Zwei Einträge auf dasselbe Festgeld (Id oder gleicher neuer Name) blockieren den nächsten Schritt. */
export function hasDuplicateDeposit(targets: DepositTarget[]): boolean {
  const seen = new Set<string>();
  for (const target of targets) {
    if ('skip' in target) continue;
    const key = 'depositId' in target
      ? `id:${target.depositId}`
      : `name:${target.create.name.trim().toLowerCase()}`;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

/** Ein neues Festgeld braucht einen Namen. */
export function hasBlankDepositName(targets: DepositTarget[]): boolean {
  return targets.some((target) => 'create' in target && target.create.name.trim() === '');
}

export interface DepositTargetsProps {
  proposals: DepositProposal[];
  /** Vom Nutzer gewählte Ziele; alles andere ist ein Vorschlag der Sitzung. */
  chosen: Record<string, DepositTarget>;
  options: DepositOption[];
  onPick(name: string, target: DepositTarget): void;
}

export function DepositTargets({ proposals, chosen, options, onPick }: DepositTargetsProps) {
  const targets = proposals.map((p) => depositTargetOf(p, chosen));
  const duplicate = hasDuplicateDeposit(targets);
  const choices: MenuChoice<string>[] = [
    ...options.map((o) => ({ value: `id:${o.id}`, label: o.name, icon: 'ledger' as const })),
    { value: 'new', label: t('import.deposit.create'), icon: 'plus' },
    { value: 'skip', label: t('import.deposit.skip'), icon: 'ban' },
  ];
  return (
    <>
      <table className="import-table deposit-table">
        <thead>
          <tr>
            <th>{t('import.deposit.excel')}</th>
            <th>{t('import.target.label')}</th>
          </tr>
        </thead>
        <tbody>
          {proposals.map((proposal, index) => {
            const target = targets[index]!;
            return (
              <tr key={proposal.name} className={'skip' in target ? 'bank-skipped' : undefined}>
                <td><Icon name="bank" className="bank-glyph" />{proposal.name}</td>
                <td>
                  <div className="import-target">
                    <SelectMenu
                      label={t('import.target.label')}
                      hideLabel
                      value={valueOf(target)}
                      choices={choices}
                      onChange={(next) => {
                        if (next === 'skip') onPick(proposal.name, { skip: true });
                        else if (next === 'new') onPick(proposal.name, { create: { name: proposal.name.trim() } });
                        else onPick(proposal.name, { depositId: Number(next.slice(3)) });
                      }}
                    />
                    {'create' in target && (
                      <input
                        type="text"
                        className="cat-input"
                        aria-label={t('import.deposit.name')}
                        value={target.create.name}
                        onChange={(event) => onPick(proposal.name, { create: { name: event.target.value } })}
                      />
                    )}
                    {proposal.source === 'savings' && (
                      <span className="import-hint">{t('import.deposit.savings')}</span>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {duplicate && <p className="import-error" role="alert">{t('import.deposit.duplicate')}</p>}
    </>
  );
}
