import { Fragment, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { DiffAction, DiffRow, DiffStatus, SheetDiff } from '../api/imports';
import { t, type MessageKey } from '../i18n';
import { CategoryPill } from '../ui/CategoryPill';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { bulkDecisions } from './bulk';
import { rowSummary } from './rowView';

const CHANGED: DiffStatus[] = ['excel_changed', 'app_changed', 'conflict', 'missing_in_excel'];

const STATUS_KEYS: Record<Exclude<DiffStatus, 'unchanged'>, MessageKey> = {
  new: 'import.status.new',
  excel_changed: 'import.status.excel_changed',
  app_changed: 'import.status.app_changed',
  conflict: 'import.status.conflict',
  missing_in_excel: 'import.status.missing_in_excel',
};

const ROW_CLASS: Record<Exclude<DiffStatus, 'unchanged'>, string> = {
  new: 'd-add',
  excel_changed: 'd-chg',
  app_changed: 'd-chg',
  conflict: 'd-conflict',
  missing_in_excel: 'd-del',
};

const ACTION_KEYS: Record<DiffAction, MessageKey> = {
  add: 'import.action.add',
  skip: 'import.action.skip',
  ignore: 'import.action.ignore',
  take_excel: 'import.action.take_excel',
  keep_app: 'import.action.keep_app',
  keep: 'import.action.keep',
  delete: 'import.action.delete',
};

interface Props {
  diffs: SheetDiff[];
  lookups: { categories: CategoryNode[]; accounts: Account[] };
  decisions: Record<string, DiffAction>;
  onDecide(key: string, action: DiffAction): void;
  onDecideMany(decisions: Record<string, DiffAction>): void;
  onNext(): void;
}

/** Alter Wert durchgestrichen vor dem neuen, wenn sich der Text geändert hat. */
function changedValue(now: string, before: string | undefined) {
  if (before === undefined || before === now) return now;
  return (
    <>
      <span className="old">{before}</span> <span>{now}</span>
    </>
  );
}

export function ReviewStep({ diffs, lookups, decisions, onDecide, onDecideMany, onNext }: Props) {
  const [selected, setSelected] = useState(0);
  const [appOpen, setAppOpen] = useState(false);
  const [bulkSkipped, setBulkSkipped] = useState<number | null>(null);

  const sheet = diffs[selected];
  if (sheet === undefined) return <div className="review" />;

  const openConflicts = diffs
    .flatMap((d) => d.rows)
    .filter((r) => r.status === 'conflict' && !decisions[r.key]).length;
  const hidden = diffs.reduce((n, d) => n + d.counts.unchanged, 0);
  const ignored = diffs.reduce((n, d) => n + d.counts.ignored, 0);

  const visible = sheet.rows.filter((r) => r.status !== 'unchanged');
  const mainRows = visible.filter((r) => r.status !== 'app_changed');
  const appRows = visible.filter((r) => r.status === 'app_changed');

  const bulkChoices: MenuChoice<DiffAction | ''>[] = [...new Set(visible.flatMap((r) => r.allowed))]
    .map((action) => ({ value: action, label: t(ACTION_KEYS[action]) }));

  const onBulk = (action: DiffAction | '') => {
    if (action === '') return;
    const result = bulkDecisions(sheet, action);
    onDecideMany(result.decisions);
    setBulkSkipped(result.skipped > 0 ? result.skipped : null);
  };

  function renderRow(r: DiffRow) {
    const shown = r.status === 'app_changed' ? r.app : (r.excel ?? r.app);
    const s = rowSummary(shown, lookups);
    const old = r.status === 'excel_changed' || r.status === 'conflict' ? rowSummary(r.base, lookups) : null;
    const excel = rowSummary(r.excel, lookups);
    const app = rowSummary(r.app, lookups);
    const line = (v: { text: string; category: string; amount: string }) =>
      [v.text, v.category, v.amount].filter(Boolean).join(' · ');
    const oldCategory = old && old.category !== s.category ? old.category : '';

    const choices: MenuChoice<DiffAction | ''>[] = [];
    if (r.defaultAction === null) choices.push({ value: '', label: t('import.action.choose') });
    for (const action of r.allowed) choices.push({ value: action, label: t(ACTION_KEYS[action]) });

    return (
      <Fragment key={r.key}>
        <tr className={ROW_CLASS[r.status as Exclude<DiffStatus, 'unchanged'>]}>
          <td className="mark cut">
            <span className={`review-mark ${r.status}`}>{t(STATUS_KEYS[r.status as Exclude<DiffStatus, 'unchanged'>])}</span>
            {r.renumbered && <span className="review-tag">{t('import.renumbered')}</span>}
            {r.previouslyDeleted && <span className="review-tag">{t('import.previouslyDeleted')}</span>}
          </td>
          <td className="rn">{r.excelNr ?? ''}</td>
          <td className="cut">{changedValue(s.text, old?.text)}</td>
          <td className="cut">
            {oldCategory && <span className="old">{oldCategory}</span>}
            {s.category && (
              <CategoryPill
                categoryId={s.categoryId}
                label={s.category}
                tree={lookups.categories}
                missing={s.newCategory}
              />
            )}
          </td>
          <td className="review-amount cut">{changedValue(s.amount, old?.amount)}</td>
          <td className="act">
            {r.allowed.length > 0 && (
              <div className="review-action">
                <SelectMenu
                  label={s.text}
                  value={decisions[r.key] ?? r.defaultAction ?? ''}
                  choices={choices}
                  onChange={(action) => {
                    if (action !== '') onDecide(r.key, action);
                  }}
                />
              </div>
            )}
          </td>
        </tr>
        {r.status === 'conflict' && (
          <tr className="review-sub">
            <td colSpan={6} className="cut">
              <div>{t('import.excel', { value: line(excel) })}</div>
              <div>{t('import.app', { value: line(app) })}</div>
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  return (
    <div className="review">
      <aside className="review-sheets">
        <ul>
          {diffs.map((d, index) => {
            const changes = CHANGED.reduce((n, status) => n + d.counts[status], 0);
            const fresh = d.counts.new;
            return (
              <li key={d.sheet}>
                <button
                  type="button"
                  className={index === selected ? 'on' : undefined}
                  onClick={() => {
                    setSelected(index);
                    setBulkSkipped(null);
                  }}
                >
                  <span>{d.sheet}</span>
                  {changes === 0 && fresh === 0 && <span className="review-muted">{t('import.sheet.unchanged')}</span>}
                  {changes > 0 && <span className="review-warn">{t('import.sheet.changes', { n: changes })}</span>}
                  {fresh > 0 && <span className="review-new">{t('import.sheet.new', { n: fresh })}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      <section className="review-main">
        <table className="import-table review-table">
          <thead>
            <tr>
              <th className="mark">{t('import.col.mark')}</th>
              <th className="rn">{t('import.col.nr')}</th>
              <th>{t('import.col.text')}</th>
              <th className="cat">{t('import.col.category')}</th>
              <th className="amount">{t('import.col.amount')}</th>
              <th className="act">
                {bulkChoices.length > 0 && (
                  <div className="review-action review-action-head">
                    <SelectMenu label={t('import.bulk.label')} value="" choices={bulkChoices} onChange={onBulk} />
                  </div>
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {mainRows.map(renderRow)}
            {appRows.length > 0 && (
              <tr className="review-group">
                <td colSpan={6}>
                  <button type="button" aria-expanded={appOpen} onClick={() => setAppOpen((open) => !open)}>
                    {t('import.appOnly', { n: appRows.length })}
                  </button>
                </td>
              </tr>
            )}
            {appOpen && appRows.map(renderRow)}
          </tbody>
        </table>
        {bulkSkipped !== null && <p className="review-hint">{t('import.bulk.skipped', { n: bulkSkipped })}</p>}
      </section>

      <footer className="review-foot">
        <span>{t('import.hidden', { n: hidden, m: ignored })}</span>
        {openConflicts > 0 && <span className="review-warn">{t('import.conflictsOpen', { n: openConflicts })}</span>}
        <button type="button" className="btn primary" disabled={openConflicts > 0} onClick={onNext}>
          {t('import.next')}
        </button>
      </footer>
    </div>
  );
}
