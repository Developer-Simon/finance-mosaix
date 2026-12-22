import { useState } from 'react';
import type { CategoryNode } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { PlannedStatement, RowDecision, StatementPlan } from '@mosaix/core/statements';
import { t } from '../i18n';
import { counted } from '../assistant/fields';
import { Icon } from '../shell/icons';
import { assistantRows } from './assistantRows';
import { applyToSameParty, decide, effective, openCount, sameParty, type Decisions } from './rowsModel';
import { StatementRowLine } from './StatementRowLine';

/** Hinweise je Auszug: Lücken (Salden), Kontostände und ungelesene Dateien. */
function statementNotes(statement: PlannedStatement): string[] {
  const notes: string[] = [];
  for (const gap of statement.gaps) {
    if (gap.side === 'before') {
      notes.push(t('statements.review.gapBefore', { a: formatCents(gap.actualCents), b: formatCents(gap.expectedCents) }));
    } else {
      notes.push(t('statements.review.gapAfter', { a: formatCents(gap.expectedCents), b: formatCents(gap.actualCents) }));
    }
  }
  return notes;
}

/** Schlüssel → Kategorie aller Zeilen, deren Vorschlag vom Assistenten stammt. */
function assistantCategories(plan: StatementPlan): Map<string, number> {
  const result = new Map<string, number>();
  for (const { key, suggestion } of plan.statements.flatMap((s) => s.rows)) {
    if (suggestion.categorySource?.kind === 'assistant' && suggestion.categoryId !== null) result.set(key, suggestion.categoryId);
  }
  return result;
}

/**
 * Verzögerung je neu eingetroffenem oder geändertem Vorschlag, in Planreihenfolge. Das Ergebnis bleibt bis zum
 * nächsten Eintreffen stehen, damit weiteres Rendern die laufende Bewegung nicht abbricht; `settle` beendet sie
 * bei einer eigenen Wahl. Beim ersten Rendern ist es leer.
 */
function useArrivals(plan: StatementPlan) {
  const rows = assistantCategories(plan);
  const [seen, setSeen] = useState(() => ({ rows, delays: new Map<string, number>() }));
  if (rows.size !== seen.rows.size || [...rows].some(([key, id]) => seen.rows.get(key) !== id)) {
    const fresh = [...rows].filter(([key, id]) => seen.rows.get(key) !== id);
    setSeen({ rows, delays: new Map(fresh.map(([key], i) => [key, Math.min(i, 7) * 40])) });
  }
  const settle = () => setSeen((s) => ({ ...s, delays: new Map() }));
  return { delays: seen.delays, settle };
}

/** Prüfung: links die Auszüge, rechts die Umsätze. Weiter erst, wenn nichts offen ist. */
export function StatementReview({ plan, decisions, categories, onChange, onBack, onNext, onAsk }: {
  plan: StatementPlan;
  decisions: Decisions;
  categories: CategoryNode[];
  onChange(next: Decisions): void;
  onBack(): void;
  onNext(): void;
  onAsk?: (count: number, byKey: boolean) => void;
}) {
  const all = plan.statements.flatMap((s) => s.rows);
  const duplicates = plan.statements.reduce((sum, s) => sum + s.duplicates, 0);
  const conflicts = plan.statements.reduce((sum, s) => sum + s.stands.filter((stand) => stand.conflict).length, 0);
  const open = openCount(plan, decisions);
  const { withoutCategory } = assistantRows(plan, decisions);
  const { delays, settle } = useArrivals(plan);

  // Buchung-Id → Schlüssel der Zeile, die sie gewählt hat.
  const takenLinks = new Map<number, string>();
  for (const row of all) {
    const booking = effective(row, decisions[row.key]).booking;
    if (typeof booking === 'object' && booking !== null) takenLinks.set(booking.link, row.key);
  }

  function patch(key: string, change: RowDecision) {
    settle();
    onChange(decide(plan, decisions, key, change));
  }

  return (
    <div className="statement-review">
      <div className="statement-review-head">
        <p>{t('statements.review.head', { n: all.length, m: duplicates })}</p>
        {onAsk && withoutCategory > 0 && (
          <button type="button" className="btn with-icon" onClick={(e) => onAsk(withoutCategory, e.detail === 0)}>
            <Icon name="sparkle" />
            {counted('assistant.ask', withoutCategory)}
          </button>
        )}
      </div>
      <div className="statement-review-grid">
        <aside className="statement-review-side">
          <ul className="statement-list">
            {plan.statements.map((s) => {
              const newCount = s.rows.length;
              return (
                <li key={s.iban} className="statement-file">
                  <div className="statement-file-name">{s.name}</div>
                  <div className="statement-period">{t('statements.period', { from: s.from, to: s.to })}</div>
                  <div className="statement-period">
                    {newCount > 0 ? t('statements.review.newCount', { n: newCount }) : t('statements.review.allImported')}
                  </div>
                  {statementNotes(s).map((note) => (
                    <p key={note} className="statement-rejection">{note}</p>
                  ))}
                </li>
              );
            })}
          </ul>
          {conflicts > 0 && <p className="statement-rejection">{t('statements.review.balanceConflicts', { n: conflicts })}</p>}
          {plan.omitted.length > 0 && (
            <p className="statement-rejection">{t('statements.review.omitted', { names: plan.omitted.join(', ') })}</p>
          )}
        </aside>
        <section className="statement-review-rows">
          {plan.statements.map((s) => (
            <div key={s.iban} className="statement-review-group">
              <h4>{s.name}</h4>
              <ul className="statement-rows">
                {s.rows.map((row) => {
                  const key = row.key;
                  const eff = effective(row, decisions[key]);
                  const edited = decisions[key]?.text !== undefined || decisions[key]?.categoryId !== undefined;
                  const party = sameParty(plan, decisions, key);
                  return (
                    <StatementRowLine
                      key={key}
                      plan={plan}
                      row={row}
                      decision={decisions[key]}
                      takenLinks={takenLinks}
                      categories={categories}
                      edited={edited && eff.booking === 'new'}
                      arriveDelay={delays.get(key)}
                      partyCount={party.length}
                      onDecide={(change) => patch(key, change)}
                      onApplyParty={() => {
                        settle();
                        onChange(applyToSameParty(plan, decisions, key));
                      }}
                    />
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      </div>
      <div className="statement-actions spread">
        <button type="button" className="btn" onClick={onBack}>{t('import.back')}</button>
        <span className="statement-period">{open > 0 ? t('statements.review.open', { n: open }) : ''}</span>
        <button type="button" className="btn primary" disabled={open > 0} onClick={onNext}>{t('import.next')}</button>
      </div>
    </div>
  );
}
