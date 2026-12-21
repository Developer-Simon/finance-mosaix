import type { CategoryNode } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { PlannedStatement, RowDecision, StatementPlan } from '@mosaix/core/statements';
import { t } from '../i18n';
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

/** Prüfung: links die Auszüge, rechts die Umsätze. Weiter erst, wenn nichts offen ist. */
export function StatementReview({ plan, decisions, categories, onChange, onBack, onNext }: {
  plan: StatementPlan;
  decisions: Decisions;
  categories: CategoryNode[];
  onChange(next: Decisions): void;
  onBack(): void;
  onNext(): void;
}) {
  const all = plan.statements.flatMap((s) => s.rows);
  const duplicates = plan.statements.reduce((sum, s) => sum + s.duplicates, 0);
  const conflicts = plan.statements.reduce((sum, s) => sum + s.stands.filter((stand) => stand.conflict).length, 0);
  const open = openCount(plan, decisions);

  // Buchung-Id → Schlüssel der Zeile, die sie gewählt hat.
  const takenLinks = new Map<number, string>();
  for (const row of all) {
    const booking = effective(row, decisions[row.key]).booking;
    if (typeof booking === 'object' && booking !== null) takenLinks.set(booking.link, row.key);
  }

  function patch(key: string, change: RowDecision) {
    onChange(decide(plan, decisions, key, change));
  }

  return (
    <div className="statement-review">
      <p className="statement-review-head">
        {t('statements.review.head', { n: all.length, m: duplicates })}
      </p>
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
                      partyCount={party.length}
                      onDecide={(change) => patch(key, change)}
                      onApplyParty={() => onChange(applyToSameParty(plan, decisions, key))}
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
