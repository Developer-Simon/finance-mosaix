import { Fragment, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { DiffAction, DiffRow, DiffStatus, RowAction, SheetDiff } from '../api/imports';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { CategoryPill } from '../ui/CategoryPill';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { BalanceReview, changedValue } from './BalanceReview';
import { bulkDecisions } from './bulk';
import { ROW_CLASS, STATUS_KEYS, actionLabel, isLinkAction } from './labels';
import { rowSummary } from './rowView';

const CHANGED: DiffStatus[] = ['excel_changed', 'app_changed', 'conflict', 'missing_in_excel'];

interface Props {
  diffs: SheetDiff[];
  lookups: { categories: CategoryNode[]; accounts: Account[] };
  decisions: Record<string, RowAction>;
  onDecide(key: string, action: RowAction): void;
  onDecideMany(decisions: Record<string, RowAction>): void;
  onNext(): void;
}

export function ReviewStep({ diffs, lookups, decisions, onDecide, onDecideMany, onNext }: Props) {
  const [selected, setSelected] = useState(0);
  const [appOpen, setAppOpen] = useState(false);
  const [bulkSkipped, setBulkSkipped] = useState<number | null>(null);

  const sheet = diffs[selected];
  if (sheet === undefined) return <div className="review" />;

  // Offen sind Konflikte und mehrdeutige Verknüpfungen (Kandidaten ohne Vorauswahl), bis eine Wahl getroffen ist.
  const openConflicts = diffs
    .flatMap((d) => [...d.rows, ...d.balances, ...d.deposits])
    .filter((r) => {
      const ambiguous = 'links' in r && (r.links?.length ?? 0) > 0 && r.defaultAction === null;
      return (r.status === 'conflict' || ambiguous) && !decisions[r.key];
    }).length;
  const hidden = diffs.reduce(
    (n, d) => n + d.counts.unchanged
      + d.balances.filter((b) => b.status === 'unchanged').length
      + d.deposits.filter((b) => b.status === 'unchanged').length,
    0,
  );
  const ignored = diffs.reduce((n, d) => n + d.counts.ignored, 0);

  const visible = sheet.rows.filter((r) => r.status !== 'unchanged');
  const mainRows = visible.filter((r) => r.status !== 'app_changed');
  const appRows = visible.filter((r) => r.status === 'app_changed');
  const visibleBalances = sheet.balances.filter((b) => b.status !== 'unchanged');
  const visibleDeposits = sheet.deposits.filter((b) => b.status !== 'unchanged');

  const bulkChoices: MenuChoice<DiffAction | ''>[] = [
    ...new Set([...visible, ...visibleBalances, ...visibleDeposits].flatMap((r) => r.allowed)),
  ].map((action) => ({ value: action, label: actionLabel(action, false) }));

  const onBulk = (action: DiffAction | '') => {
    if (action === '') return;
    const result = bulkDecisions(sheet, action);
    onDecideMany(result.decisions);
    setBulkSkipped(result.skipped > 0 ? result.skipped : null);
  };

  function renderRow(r: DiffRow) {
    const shown = r.status === 'app_changed' ? r.app : (r.excel ?? r.app);
    const s = rowSummary(shown, lookups);
    // Ohne alten Wert (base null, z. B. bei einer Korrektur) wird nichts durchgestrichen.
    const old = (r.status === 'excel_changed' || r.status === 'conflict') && r.base !== null
      ? rowSummary(r.base, lookups)
      : null;
    const excel = rowSummary(r.excel, lookups);
    const app = rowSummary(r.app, lookups);
    const line = (v: { text: string; category: string; amount: string }) =>
      [v.text, v.category, v.amount].filter(Boolean).join(' · ');
    const oldCategory = old && old.category !== s.category ? old.category : '';

    const choices: MenuChoice<RowAction | ''>[] = [];
    if (r.defaultAction === null) choices.push({ value: '', label: t('import.action.choose') });
    // Verknüpfungskandidaten zuerst; Korrekturen tragen ihre eigene Bezeichnung.
    for (const link of r.links ?? []) {
      choices.push({
        value: `link:${link.transactionId}`,
        label: link.correction ? actionLabel('take_excel', true) : t('import.link.candidate', { date: link.date, text: link.text }),
      });
    }
    const linked = (r.links?.length ?? 0) > 0;
    for (const action of r.allowed) {
      choices.push({ value: action, label: actionLabel(action, linked || r.correction === true) });
    }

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
            const changes = CHANGED.reduce((n, status) => n + d.counts[status], 0)
              + d.balances.filter((b) => CHANGED.includes(b.status)).length
              + d.deposits.filter((b) => CHANGED.includes(b.status)).length;
            const fresh = d.counts.new
              + d.balances.filter((b) => b.status === 'new').length
              + d.deposits.filter((b) => b.status === 'new').length;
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
        <div className="review-card">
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
        </div>
        <BalanceReview
          balances={sheet.balances}
          decisions={decisions}
          onDecide={onDecide}
          title={t('import.balances.title')}
          nameLabel={t('import.balances.account')}
          icon="bank"
        />
        <BalanceReview
          balances={sheet.deposits}
          decisions={decisions}
          onDecide={onDecide}
          title={t('import.deposits')}
          nameLabel={t('import.deposit.excel')}
          icon="ledger"
          isDeposit
        />
        {bulkSkipped !== null && <p className="review-hint">{t('import.bulk.skipped', { n: bulkSkipped })}</p>}
      </section>

      <footer className="review-foot">
        <span>{t('import.hidden', { n: hidden, m: ignored })}</span>
        {openConflicts > 0 && (
          <span className="review-warn review-open"><Icon name="alert" />{t('import.conflictsOpen', { n: openConflicts })}</span>
        )}
        <button type="button" className="btn primary with-icon" disabled={openConflicts > 0} onClick={onNext}>
          {t('import.next')}<Icon name="chevron" />
        </button>
      </footer>
    </div>
  );
}
