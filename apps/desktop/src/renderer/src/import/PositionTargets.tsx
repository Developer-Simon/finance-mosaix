import type { DepotChoice, PositionProposal, PositionTarget } from '../api/imports';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';

/** Vorhandenes Wertpapier oder Depot für die Auswahl. */
export interface PositionOption { id: number; name: string; archived?: boolean }

/** Gewähltes Ziel einer Excel-Position oder, ohne Wahl, der Vorschlag der Sitzung. */
export function positionTargetOf(proposal: PositionProposal, chosen: Record<string, PositionTarget>): PositionTarget {
  return chosen[proposal.key] ?? proposal.target;
}

/** Ein Wertpapier belegt sein Ziel: vorhandenes per Id, neues per Name; Überspringen belegt nichts. */
function claimOf(target: PositionTarget): string | null {
  if ('skip' in target) return null;
  if ('securityId' in target) return `id:${target.securityId}`;
  return `name:${target.create.name.trim().toLowerCase()}`;
}

/** Zwei Zeilen desselben Blatts auf dasselbe Wertpapier blockieren den nächsten Schritt; in verschiedenen Blättern nicht. */
export function duplicatePosition(proposals: PositionProposal[], chosen: Record<string, PositionTarget>): boolean {
  const seen = new Set<string>();
  for (const proposal of proposals) {
    const claim = claimOf(positionTargetOf(proposal, chosen));
    if (claim === null) continue;
    for (const sheet of proposal.sheets) {
      const key = `${sheet}\u0000${claim}`;
      if (seen.has(key)) return true;
      seen.add(key);
    }
  }
  return false;
}

/** Ein neues Wertpapier braucht einen Namen, ein neues Depot ebenso. */
export function hasBlankPosition(proposals: PositionProposal[], chosen: Record<string, PositionTarget>): boolean {
  return proposals.some((p) => {
    const target = positionTargetOf(p, chosen);
    if (!('create' in target)) return false;
    const depot = target.create.depot;
    return target.create.name.trim() === '' || (typeof depot === 'string' && depot.slice('new:'.length).trim() === '');
  });
}

/** Name eines neuen Wertpapiers oder Depots, der schon vorhanden ist oder zu lang ist; sonst null. Spiegelt resolvePositions im Core. */
export function positionNameProblem(
  proposals: PositionProposal[],
  chosen: Record<string, PositionTarget>,
  securities: PositionOption[],
  depots: PositionOption[],
): 'long' | 'taken' | null {
  const lower = (options: PositionOption[]): Set<string> => new Set(options.map((o) => o.name.trim().toLowerCase()));
  // Wertpapiere und Depots haben getrennte Namen: Ein Wertpapier darf heißen wie ein Depot.
  const takenSecurities = lower(securities);
  const takenDepots = lower(depots);
  let clash = false;
  for (const proposal of proposals) {
    const target = positionTargetOf(proposal, chosen);
    if (!('create' in target)) continue;
    const name = target.create.name.trim();
    const depot = typeof target.create.depot === 'string' ? target.create.depot.slice('new:'.length).trim() : null;
    if (name.length > 60 || (depot !== null && depot.length > 60)) return 'long';
    if (takenSecurities.has(name.toLowerCase()) || (depot !== null && takenDepots.has(depot.toLowerCase()))) clash = true;
  }
  return clash ? 'taken' : null;
}

/** Auswahlwert: „sec:4“ (vorhanden), „new“ oder „skip“. */
function valueOf(target: PositionTarget): string {
  if ('skip' in target) return 'skip';
  if ('create' in target) return 'new';
  return `sec:${target.securityId}`;
}

/** Auswahlwert des Depots: „none“, „dep:2“ oder „new“. */
function depotValueOf(depot: DepotChoice): string {
  if (depot === null) return 'none';
  if (typeof depot === 'string') return 'new';
  return `dep:${depot}`;
}

export interface PositionTargetsProps {
  proposals: PositionProposal[];
  /** Vom Nutzer gewählte Ziele; alles andere ist ein Vorschlag der Sitzung. */
  chosen: Record<string, PositionTarget>;
  securities: PositionOption[];
  depots: PositionOption[];
  onPick(key: string, target: PositionTarget): void;
}

export function PositionTargets({ proposals, chosen, securities, depots, onPick }: PositionTargetsProps) {
  const duplicate = duplicatePosition(proposals, chosen);
  const nameProblem = positionNameProblem(proposals, chosen, securities, depots);
  const securityChoices: MenuChoice<string>[] = [
    ...securities.map((s) => ({ value: `sec:${s.id}`, label: s.name, icon: 'coins' as const })),
    { value: 'new', label: t('import.target.create'), icon: 'plus' },
    { value: 'skip', label: t('import.target.skip'), icon: 'ban' },
  ];
  // Archivierte Depots stehen nur bei der Zeile, die sie schon nutzt.
  const depotChoices = (selected: string): MenuChoice<string>[] => [
    { value: 'none', label: t('import.position.noDepot'), icon: 'wallet' },
    ...depots.filter((d) => !d.archived || selected === `dep:${d.id}`)
      .map((d) => ({ value: `dep:${d.id}`, label: d.name, icon: 'wallet' as const })),
    { value: 'new', label: t('import.position.newDepot'), icon: 'plus' },
  ];
  return (
    <>
      <table className="import-table deposit-table">
        <thead>
          <tr>
            <th>{t('import.position.excel')}</th>
            <th>{t('import.target.label')}</th>
          </tr>
        </thead>
        <tbody>
          {proposals.map((proposal) => {
            const target = positionTargetOf(proposal, chosen);
            const create = 'create' in target ? target.create : null;
            const newDepot = create !== null && typeof create.depot === 'string' ? create.depot.slice('new:'.length) : null;
            return (
              <tr key={proposal.key} className={'skip' in target ? 'bank-skipped' : undefined}>
                <td><Icon name="coins" className="bank-glyph" />{proposal.name}</td>
                <td>
                  <div className="import-target">
                    <SelectMenu
                      label={t('import.target.label')}
                      hideLabel
                      value={valueOf(target)}
                      choices={securityChoices}
                      onChange={(next) => {
                        if (next === 'skip') return onPick(proposal.key, { skip: true });
                        if (next === 'new') return onPick(proposal.key, { create: { name: proposal.name, depot: null } });
                        return onPick(proposal.key, { securityId: Number(next.slice('sec:'.length)) });
                      }}
                    />
                    {create !== null && (
                      <input
                        type="text"
                        className="cat-input"
                        aria-label={t('import.position.name')}
                        value={create.name}
                        onChange={(event) => onPick(proposal.key, { create: { name: event.target.value, depot: create.depot } })}
                      />
                    )}
                    {create !== null && (
                      <SelectMenu
                        label={t('import.positions')}
                        hideLabel
                        value={depotValueOf(create.depot)}
                        choices={depotChoices(depotValueOf(create.depot))}
                        onChange={(next) => {
                          const depot: DepotChoice = next === 'none' ? null
                            : next === 'new' ? 'new:'
                            : Number(next.slice('dep:'.length));
                          onPick(proposal.key, { create: { name: create.name, depot } });
                        }}
                      />
                    )}
                    {create !== null && newDepot !== null && (
                      <input
                        type="text"
                        className="cat-input"
                        aria-label={t('import.position.depotName')}
                        value={newDepot}
                        onChange={(event) => {
                          const depot: DepotChoice = `new:${event.target.value}`;
                          onPick(proposal.key, { create: { name: create.name, depot } });
                        }}
                      />
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {duplicate && (
        <p className="import-error" role="alert">{t('import.position.duplicate')}</p>
      )}
      {nameProblem === 'taken' && (
        <p className="import-error" role="alert">{t('import.position.nameTaken')}</p>
      )}
      {nameProblem === 'long' && (
        <p className="import-error" role="alert">{t('import.position.nameLong')}</p>
      )}
    </>
  );
}
