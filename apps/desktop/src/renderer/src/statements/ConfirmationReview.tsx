import type { InterestMode, DepositTerms } from '@mosaix/core';
import type {
  ConfirmationCheck,
  ConfirmationItem,
  ConfirmationPlan,
  ConfirmationProblem,
  ConfirmationSplit,
  ConfirmationTarget,
} from '@mosaix/core/statements';
import { formatDate, formatRate } from '../deposits/format';
import { t, useLocale } from '../i18n';
import { formatEuro, formatMonthShort } from '../reports/format';
import { type ConfirmationDraft, type ConfirmationDrafts, choiceValue, choose } from './confirmationModel';

const MODES: InterestMode[] = ['end', 'compound', 'payout'];

export interface ConfirmationReviewProps {
  plan: ConfirmationPlan;
  drafts: ConfirmationDrafts;
  /** Probleme und Aufteilungen der letzten Prüfung; null, solange sie läuft. */
  check: ConfirmationCheck | null;
  onChange(next: ConfirmationDrafts): void;
}

/** Karten der Einlagebestätigungen mit Auswahl, Abweichungen und Aufteilungen. */
export function ConfirmationReview({ plan, drafts, check, onChange }: ConfirmationReviewProps) {
  useLocale();
  const targets = new Map(plan.targets.map((target) => [target.depositId, target]));

  return (
    <section className="confirmation-review">
      <h3 className="confirmation-title">{t('statements.confirmation.title', { n: plan.items.length })}</h3>
      <ul className="confirmation-list">
        {plan.items.map((item) => {
          const draft = drafts[item.key];
          if (draft === undefined) return null;
          const reasons = (check?.problems ?? []).filter((p) => p.key === item.key).map((p) => p.reason);
          return (
            <li key={item.key}>
              <ConfirmationCard
                plan={plan}
                item={item}
                draft={draft}
                targets={plan.targets}
                targetsById={targets}
                reasons={reasons}
                onChange={(next) => onChange({ ...drafts, [item.key]: next })}
              />
            </li>
          );
        })}
      </ul>
      {check?.splits.map((split) => <SplitNote key={split.depositId} split={split} />)}
    </section>
  );
}

interface CardProps {
  plan: ConfirmationPlan;
  item: ConfirmationItem;
  draft: ConfirmationDraft;
  targets: ConfirmationTarget[];
  targetsById: Map<number, ConfirmationTarget>;
  reasons: ConfirmationProblem[];
  onChange(next: ConfirmationDraft): void;
}

function ConfirmationCard({ plan, item, draft, targets, targetsById, reasons, onChange }: CardProps) {
  const target = draft.depositId === null ? undefined : targetsById.get(draft.depositId);
  // Bei „ergänzen“ mit vorhandenen Vertragsdaten: die Zinsart kommt von dort und steht nur als Text da.
  const existing = draft.as === 'fill' ? target?.terms ?? null : null;
  const differences = existing === null ? [] : fieldDifferences(item, existing);
  const askMode = draft.as === 'new' || draft.as === 'part' || (draft.as === 'fill' && existing === null);
  const askName = draft.as === 'new' || draft.as === 'part';
  const partTargets = targets.filter((target) => target.canSplit);

  return (
    <article className={`confirmation-card${draft.as === 'skip' ? ' is-skipped' : ''}`} data-key={item.key}>
      <header className="confirmation-head">
        <strong>{item.bank}</strong>
        <span className="num">{formatEuro(item.principalCents)}</span>
        <span className="confirmation-due">{t('statements.confirmation.due', { date: formatDate(item.maturity) })}</span>
      </header>

      {item.known !== null ? (
        <p className="confirmation-known">{t('statements.confirmation.known', { name: item.known })}</p>
      ) : (
        <div className="confirmation-fields">
          <label className="confirmation-field">
            <span>{t('statements.confirmation.as')}</span>
            <select value={choiceValue(draft)} onChange={(e) => onChange(choose(plan, item.key, draft, e.target.value))}>
              <option value="new">{t('statements.confirmation.new')}</option>
              <option value="skip">{t('statements.confirmation.skip')}</option>
              <optgroup label={t('statements.confirmation.fill')}>
                {targets.map((target) => (
                  <option key={target.depositId} value={`fill:${target.depositId}`}>{target.name}</option>
                ))}
              </optgroup>
              {partTargets.length > 0 && (
                <optgroup label={t('statements.confirmation.part')}>
                  {partTargets.map((target) => (
                    <option key={target.depositId} value={`part:${target.depositId}`}>{target.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>

          {askName && (
            <label className="confirmation-field">
              <span>{t('statements.confirmation.name')}</span>
              <input type="text" value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} />
            </label>
          )}

          {askMode && (
            <label className="confirmation-field">
              <span>{t('statements.confirmation.mode')}</span>
              <select value={draft.mode ?? ''} onChange={(e) => onChange({ ...draft, mode: e.target.value === '' ? null : (e.target.value as InterestMode) })}>
                {draft.mode === null && <option value="">{t('statements.confirmation.modeChoose')}</option>}
                {MODES.map((mode) => <option key={mode} value={mode}>{t(`deposits.mode.${mode}`)}</option>)}
              </select>
            </label>
          )}
          {!askMode && draft.mode !== null && (
            <p className="confirmation-hint">{t('statements.confirmation.mode')}: {t(`deposits.mode.${draft.mode}`)}</p>
          )}
          {askMode && draft.mode === null && <p className="confirmation-hint">{t('statements.confirmation.modeHint')}</p>}
        </div>
      )}

      {item.printedMaturity !== null && (
        <p className="confirmation-hint">
          {t('statements.confirmation.printed', { date: formatDate(item.printedMaturity), computed: formatDate(item.maturity) })}
        </p>
      )}

      {differences.length > 0 && (
        <table className="confirmation-diff">
          <thead>
            <tr>
              <th />
              <th>{t('statements.confirmation.old')}</th>
              <th>{t('statements.confirmation.fromDocument')}</th>
            </tr>
          </thead>
          <tbody>
            {differences.map((row) => (
              <tr key={row.label}>
                <th scope="row">{t(row.label)}</th>
                <td className="num">{row.old}</td>
                <td className="num">{row.new}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {draft.as === 'fill' && (reasons.includes('differs') || draft.overwrite) && (
        <label className="confirmation-check">
          <input type="checkbox" checked={draft.overwrite} onChange={(e) => onChange({ ...draft, overwrite: e.target.checked })} />
          <span>{t('statements.confirmation.overwrite')}</span>
        </label>
      )}

      {reasons.map((reason) => (
        <p key={reason} className="confirmation-problem">{t(`statements.confirmation.problem.${reason}`)}</p>
      ))}
    </article>
  );
}

/** Felder, in denen die Vertragsdaten vom Dokument abweichen: alter und neuer Wert als Text. */
function fieldDifferences(item: ConfirmationItem, terms: DepositTerms): { label: 'ledger.col.amount' | 'import.terms.rate' | 'deposits.term' | 'import.terms.start'; old: string; new: string }[] {
  const rows: { label: 'ledger.col.amount' | 'import.terms.rate' | 'deposits.term' | 'import.terms.start'; old: string; new: string }[] = [];
  if (terms.principalCents !== item.principalCents) rows.push({ label: 'ledger.col.amount', old: formatEuro(terms.principalCents), new: formatEuro(item.principalCents) });
  if (terms.rateMilli !== item.rateMilli) rows.push({ label: 'import.terms.rate', old: formatRate(terms.rateMilli), new: formatRate(item.rateMilli) });
  if (terms.months !== item.months) rows.push({ label: 'deposits.term', old: String(terms.months), new: String(item.months) });
  if (terms.start !== item.start) rows.push({ label: 'import.terms.start', old: formatDate(terms.start), new: formatDate(item.start) });
  return rows;
}

function SplitNote({ split }: { split: ConfirmationSplit }) {
  return (
    <div className="confirmation-split">
      <p>{t('statements.confirmation.split', { name: split.name, value: formatEuro(split.partsCents), rest: formatEuro(split.restCents) })}</p>
      {split.bookings > 0 && <p className="confirmation-hint">{t('statements.confirmation.bookings', { n: split.bookings })}</p>}
      {split.deviations.length > 0 && (
        <>
          <p className="confirmation-hint">{t('deposits.split.deviations')}</p>
          <ul className="confirmation-deviations">
            {split.deviations.map((d) => (
              <li key={d.month}>
                {`${formatMonthShort(d.month)} ${d.month.slice(0, 4)}: ${formatEuro(d.oldCents)} → ${formatEuro(d.newCents)}`}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
