import { Fragment, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { DiffAction, DiffRow, DiffStatus, SheetDiff } from '../api/imports';
import { t, type MessageKey } from '../i18n';
import { rowSummary } from './rowView';

const CHANGED: DiffStatus[] = ['excel_changed', 'app_changed', 'conflict', 'missing_in_excel'];

const STATUS_KEYS: Record<Exclude<DiffStatus, 'unchanged'>, MessageKey> = {
  new: 'import.status.new',
  excel_changed: 'import.status.excel_changed',
  app_changed: 'import.status.app_changed',
  conflict: 'import.status.conflict',
  missing_in_excel: 'import.status.missing_in_excel',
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
  onBulk(sheet: string, status: DiffStatus, action: DiffAction): void;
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

export function ReviewStep({ diffs, lookups, decisions, onDecide, onBulk, onNext }: Props) {
  const [selected, setSelected] = useState(0);
  const [appOpen, setAppOpen] = useState(false);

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

  function renderRow(r: DiffRow) {
    const shown = r.status === 'app_changed' ? r.app : (r.excel ?? r.app);
    const s = rowSummary(shown, lookups);
    const old = r.status === 'excel_changed' || r.status === 'conflict' ? rowSummary(r.base, lookups) : null;
    const excel = rowSummary(r.excel, lookups);
    const app = rowSummary(r.app, lookups);
    const line = (v: { text: string; category: string; amount: string }) =>
      [v.text, v.category, v.amount].filter(Boolean).join(' · ');

    return (
      <Fragment key={r.key}>
        <tr>
          <td>
            <span className={`review-mark ${r.status}`}>{t(STATUS_KEYS[r.status as Exclude<DiffStatus, 'unchanged'>])}</span>
            {r.renumbered && <span className="review-tag">{t('import.renumbered')}</span>}
            {r.previouslyDeleted && <span className="review-tag">{t('import.previouslyDeleted')}</span>}
          </td>
          <td>{r.excelNr ?? ''}</td>
          <td>{changedValue(s.text, old?.text)}</td>
          <td>{changedValue(s.category, old?.category)}</td>
          <td className="review-amount">{changedValue(s.amount, old?.amount)}</td>
          <td>
            {r.allowed.length > 0 && (
              <select
                aria-label={s.text}
                value={decisions[r.key] ?? r.defaultAction ?? ''}
                onChange={(e) => {
                  if (e.target.value) onDecide(r.key, e.target.value as DiffAction);
                }}
              >
                {r.defaultAction === null && <option value="">{t('import.action.choose')}</option>}
                {r.allowed.map((action) => (
                  <option key={action} value={action}>{t(ACTION_KEYS[action])}</option>
                ))}
              </select>
            )}
          </td>
        </tr>
        {r.status === 'conflict' && (
          <tr className="review-sub">
            <td colSpan={6}>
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
                  onClick={() => setSelected(index)}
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
        <div className="review-bulk">
          <button type="button" className="btn" onClick={() => onBulk(sheet.sheet, 'excel_changed', 'take_excel')}>
            {t('import.bulk.excel')}
          </button>
          <button type="button" className="btn" onClick={() => onBulk(sheet.sheet, 'new', 'add')}>
            {t('import.bulk.new')}
          </button>
        </div>

        <table className="import-table">
          <thead>
            <tr>
              <th>{t('import.col.mark')}</th>
              <th>{t('import.col.nr')}</th>
              <th>{t('import.col.text')}</th>
              <th>{t('import.col.category')}</th>
              <th>{t('import.col.amount')}</th>
              <th>{t('import.col.action')}</th>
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
