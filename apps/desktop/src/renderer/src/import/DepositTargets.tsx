import { Fragment, useState } from 'react';
import type { DepositProposal, DepositTarget } from '../api/imports';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { EMPTY_DRAFT, maturityAfter, principalText, startText, termsOf, type TermsDefaults, type TermsDraft } from './depositTerms';

/** Vorhandenes Festgeld für die Auswahl. */
export interface DepositOption { id: number; name: string }

/** Gewähltes Ziel eines Excel-Festgelds oder, ohne Wahl, der Vorschlag der Sitzung. */
export function depositTargetOf(proposal: DepositProposal, chosen: Record<string, DepositTarget>): DepositTarget {
  return chosen[proposal.name] ?? proposal.target;
}

/** Auswahlwert: „id:4“ (Festgeld), „sum:4,5“ (Summe), „savings:9“ (Tagesgeld), „new“, „newSavings“ oder „skip“. */
function valueOf(target: DepositTarget): string {
  if ('skip' in target) return 'skip';
  if ('create' in target) return 'new';
  if ('createSavings' in target) return 'newSavings';
  if ('savingsAccountId' in target) return `savings:${target.savingsAccountId}`;
  if ('depositIds' in target) return `sum:${target.depositIds.join(',')}`;
  return `id:${target.depositId}`;
}

function targetOf(value: string, name: string): DepositTarget {
  if (value === 'skip') return { skip: true };
  if (value === 'new') return { create: { name: name.trim() } };
  if (value === 'newSavings') return { createSavings: true };
  if (value.startsWith('sum:')) return { depositIds: value.slice(4).split(',').map(Number) };
  const id = Number(value.slice(value.indexOf(':') + 1));
  return value.startsWith('savings:') ? { savingsAccountId: id } : { depositId: id };
}

/**
 * Zwei Einträge auf dasselbe Ziel blockieren den nächsten Schritt: dasselbe Festgeld (Id oder
 * gleicher neuer Name) oder dasselbe vorhandene Tagesgeld. Neue Tagesgelder heißen wie ihr Eintrag.
 */
export function duplicateDepositKind(targets: DepositTarget[]): 'deposit' | 'savings' | null {
  const seen = new Set<string>();
  for (const target of targets) {
    if ('skip' in target || 'createSavings' in target) continue;
    const key = 'create' in target ? `name:${target.create.name.trim().toLowerCase()}` : valueOf(target);
    if (seen.has(key)) return 'savingsAccountId' in target ? 'savings' : 'deposit';
    seen.add(key);
  }
  return null;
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
  /** Vorhandene Tagesgeldkonten. */
  savingsOptions: DepositOption[];
  onPick(name: string, target: DepositTarget): void;
  drafts: Record<string, TermsDraft>;
  defaultsOf(proposal: DepositProposal): TermsDefaults;
  onTerms(name: string, draft: TermsDraft): void;
}

const MODES = ['end', 'compound', 'payout'] as const;
const MODE_KEYS = { end: 'import.terms.mode.end', compound: 'import.terms.mode.compound', payout: 'import.terms.mode.payout' } as const;

/** Vertragsfelder eines neuen Festgelds. */
function TermsFields({ draft, defaults, onChange }: { draft: TermsDraft; defaults: TermsDefaults; onChange(draft: TermsDraft): void }) {
  const terms = termsOf(draft, defaults);
  const due = terms !== null && terms !== 'invalid' ? maturityAfter(terms.start, terms.months) : null;
  const field = (label: string, value: string, patch: (next: string) => Partial<TermsDraft>, type = 'text') => (
    <label className="terms-field">
      <span>{label}</span>
      <input type={type} className="cat-input" value={value} onChange={(e) => onChange({ ...draft, ...patch(e.target.value) })} />
    </label>
  );
  return (
    <div className="terms">
      {field(t('import.terms.rate'), draft.rate, (rate) => ({ rate }))}
      {field(t('import.terms.maturity'), draft.maturity, (maturity) => ({ maturity }), 'date')}
      {field(t('import.terms.start'), startText(draft, defaults), (start) => ({ start }), 'date')}
      {field(t('import.terms.principal'), principalText(draft, defaults), (principal) => ({ principal }))}
      <div className="terms-field">
        <span aria-hidden="true">{t('import.terms.mode')}</span>
        <SelectMenu
          label={t('import.terms.mode')}
          hideLabel
          value={draft.mode ?? 'end'}
          choices={MODES.map((mode) => ({ value: mode, label: t(MODE_KEYS[mode]) }))}
          onChange={(mode) => onChange({ ...draft, mode })}
        />
      </div>
      {/* Solange noch getippt wird nur ein Hinweis; rot erst, wenn beides ausgefüllt und trotzdem falsch ist. */}
      {terms === 'invalid' && (
        <p className={`terms-note ${draft.rate.trim() !== '' && draft.maturity !== '' ? 'import-error' : 'import-hint'}`} role="status">
          {t('import.terms.incomplete')}
        </p>
      )}
      {due !== null && due !== draft.maturity && <p className="terms-note import-hint">{t('import.terms.due', { date: due })}</p>}
    </div>
  );
}

export function DepositTargets({ proposals, chosen, options, savingsOptions, onPick, drafts, defaultsOf, onTerms }: DepositTargetsProps) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const targets = proposals.map((p) => depositTargetOf(p, chosen));
  const duplicate = duplicateDepositKind(targets);
  const choices: MenuChoice<string>[] = [
    ...options.map((o) => ({ value: `id:${o.id}`, label: o.name, icon: 'ledger' as const })),
    { value: 'new', label: t('import.deposit.create'), icon: 'plus' },
    ...savingsOptions.map((o) => ({ value: `savings:${o.id}`, label: t('import.deposit.toSavings', { name: o.name }), icon: 'bank' as const })),
    { value: 'newSavings', label: t('import.deposit.createSavings'), icon: 'bank' },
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
            const expanded = 'create' in target && (open[proposal.name] ?? drafts[proposal.name] !== undefined);
            return (
              <Fragment key={proposal.name}>
              <tr className={'skip' in target ? 'bank-skipped' : undefined}>
                <td><Icon name="bank" className="bank-glyph" />{proposal.name}</td>
                <td>
                  <div className="import-target">
                    <SelectMenu
                      label={t('import.target.label')}
                      hideLabel
                      value={valueOf(target)}
                      choices={choices}
                      onChange={(next) => onPick(proposal.name, targetOf(next, proposal.name))}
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
                    {'create' in target && (
                      <button
                        type="button"
                        className="terms-toggle"
                        aria-expanded={expanded}
                        onClick={() => setOpen((prev) => ({ ...prev, [proposal.name]: !expanded }))}
                      >
                        <Icon name="chevron" />{t('import.terms.title')}
                      </button>
                    )}
                    {proposal.source === 'savings' && 'skip' in target && (
                      <span className="import-hint">{t('import.deposit.savings')}</span>
                    )}
                  </div>
                </td>
              </tr>
              {'create' in target && (
                <tr className="terms-row">
                  <td colSpan={2}>
                    <div className={expanded ? 'terms-collapse open' : 'terms-collapse'}>
                      <div className="terms-clip">
                        <TermsFields
                          draft={drafts[proposal.name] ?? EMPTY_DRAFT}
                          defaults={defaultsOf(proposal)}
                          onChange={(draft) => onTerms(proposal.name, draft)}
                        />
                      </div>
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {duplicate !== null && (
        <p className="import-error" role="alert">
          {t(duplicate === 'savings' ? 'import.deposit.duplicateSavings' : 'import.deposit.duplicate')}
        </p>
      )}
    </>
  );
}
