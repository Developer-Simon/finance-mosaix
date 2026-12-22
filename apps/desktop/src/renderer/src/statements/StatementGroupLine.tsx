import type { ReactNode } from 'react';
import { formatCents } from '@mosaix/core/money';
import type { StatementPlan } from '@mosaix/core/statements';
import { t } from '../i18n';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { groupSum, type DraftGroup } from './groupsModel';
import { bookingValue, candidateLabel } from './StatementRowLine';

/** Gruppe in der Prüfung: Summe, Buchungswahl und Trennen; darunter die Zeilen der Gruppe. */
export function StatementGroupLine({ plan, group, parts, takenLinks, busy, onChange, onSeparate, lineRef, children }: {
  plan: StatementPlan;
  group: DraftGroup;
  parts: number;
  /** Besitzer dieser Gruppe ist `group:${group.id}`. */
  takenLinks: Map<number, string>;
  busy: boolean;
  onChange(next: DraftGroup): void;
  onSeparate(): void;
  lineRef(el: HTMLLIElement | null): void;
  children: ReactNode;
}) {
  const sum = groupSum(plan, group);
  const isNew = group.booking === 'new';

  // Kandidaten, die frei sind oder dieser Gruppe gehören; „Offen“ steht vorn, solange nichts gewählt ist.
  const bookingChoices: MenuChoice<string>[] = [
    { value: 'new', label: t('statements.row.new') },
    ...group.candidates
      .filter((c) => {
        const owner = takenLinks.get(c.transactionId);
        return owner === undefined || owner === `group:${group.id}`;
      })
      .map((c): MenuChoice<string> => ({ value: `link:${c.transactionId}`, label: candidateLabel(c) })),
  ];
  if (group.booking === null) {
    bookingChoices.unshift({ value: '', label: t('statements.row.open', { n: group.candidates.length }) });
  }

  return (
    <li
      className={`statement-group${group.booking === null ? ' is-open' : ''}`}
      tabIndex={-1}
      ref={lineRef}
      aria-label={group.text}
    >
      <div className="statement-row-main">
        {isNew && <span className="statement-row-text">{group.text}</span>}
        {isNew && (
          <span className="statement-group-result">
            {parts === 1 ? t('statements.group.one') : t('statements.group.parts', { n: parts })}
          </span>
        )}
        <span className={sum > 0 ? 'statement-row-amount in' : 'statement-row-amount'}>{formatCents(sum)}</span>
      </div>
      <div className="statement-row-controls">
        <SelectMenu
          label={t('statements.row.column.booking')}
          hideLabel
          value={bookingValue(group.booking)}
          choices={bookingChoices}
          onChange={(value) => {
            if (value === '') return;
            if (value === 'new') onChange({ ...group, booking: 'new' });
            else onChange({ ...group, booking: { link: Number(value.slice(5)) } });
          }}
        />
        {isNew && (
          <input
            type="text"
            className="cat-input"
            aria-label={t('statements.group.text')}
            maxLength={200}
            value={group.text}
            disabled={busy}
            onChange={(event) => onChange({ ...group, text: event.target.value })}
          />
        )}
        <button type="button" className="btn" disabled={busy} onClick={onSeparate}>
          {t('statements.group.separate')}
        </button>
      </div>
      <ul className="statement-group-rows">{children}</ul>
    </li>
  );
}
