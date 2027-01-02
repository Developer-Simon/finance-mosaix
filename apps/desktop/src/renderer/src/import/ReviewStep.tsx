import { Fragment, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { DiffAction, DiffRow, DiffStatus, RowAction, SheetDiff, SplitPart } from '../api/imports';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { CategoryPill } from '../ui/CategoryPill';
import { Segmented } from '../ui/Segmented';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { BalanceReview, changedValue } from './BalanceReview';
import { bulkDecisions } from './bulk';
import { ROW_CLASS, STATUS_KEYS, actionLabel, isLinkAction } from './labels';
import { rowSummary } from './rowView';
import { SplitRowDialog } from './SplitRowDialog';

type Tab = 'bookings' | 'balances' | 'deposits';
const TAB_KEYS = { bookings: 'import.tab.bookings', balances: 'import.tab.balances', deposits: 'import.tab.deposits' } as const;

const CHANGED: DiffStatus[] = ['excel_changed', 'app_changed', 'conflict', 'missing_in_excel'];

interface Props {
  diffs: SheetDiff[];
  lookups: { categories: CategoryNode[]; accounts: Account[] };
  decisions: Record<string, RowAction>;
  onDecide(key: string, action: RowAction): void;
  onDecideMany(decisions: Record<string, RowAction>): void;
  /** Aufteilungen neuer Excel-Zeilen: Zeilenschlüssel → Teile. */
  splits?: Record<string, SplitPart[]>;
  onSplit?(key: string, parts: SplitPart[] | undefined): void;
  /** Einordnung geänderter Festgeld-Stände: Zins oder Ein-/Auszahlung. */
  kinds?: Record<string, 'interest' | 'flow'>;
  onKind?(key: string, kind: 'interest' | 'flow'): void;
  /** Summenzeilen: gewähltes Festgeld für die Differenz. */
  assignments?: Record<string, number>;
  onAssign?(key: string, depositId: number): void;
  onBack?(): void;
  onNext(): void;
}

export function ReviewStep({ diffs, lookups, decisions, onDecide, onDecideMany, onBack, onNext, kinds = {}, onKind = () => {}, assignments = {}, onAssign = () => {}, splits = {}, onSplit = () => {} }: Props) {
  const [selected, setSelected] = useState(0);
  const [splitKey, setSplitKey] = useState<string | null>(null);
  const [picked, setPicked] = useState<Tab | null>(null);
  const [appOpen, setAppOpen] = useState(false);
  const [bulkSkipped, setBulkSkipped] = useState<number | null>(null);

  const sheet = diffs[selected];
  if (sheet === undefined) return <div className="review" />;

  // Offen sind Konflikte und mehrdeutige Verknüpfungen (Kandidaten ohne Vorauswahl), bis eine Wahl getroffen ist.
  const isOpen = (r: SheetDiff['rows' | 'balances' | 'deposits'][number]) => {
    const ambiguous = 'links' in r && (r.links?.length ?? 0) > 0 && r.defaultAction === null;
    // Summenzeile: ohne Aktion oder mit Excel übernehmen ohne gewähltes Festgeld ist die Wahl offen.
    const effective = decisions[r.key] ?? r.defaultAction;
    const sumOpen = 'parts' in r && r.status !== 'unchanged'
      && (effective === null || (effective === 'take_excel' && (assignments[r.key] ?? r.assign ?? null) === null));
    return (r.status === 'conflict' || ambiguous || sumOpen) && (!decisions[r.key] || sumOpen);
  };
  const openConflicts = diffs.flatMap((d) => [...d.rows, ...d.balances, ...d.deposits]).filter(isOpen).length;
  const hidden = diffs.reduce(
    (n, d) => n + d.counts.unchanged
      + d.balances.filter((b) => b.status === 'unchanged').length
      + d.deposits.filter((b) => b.status === 'unchanged').length,
    0,
  );
  const ignored = diffs.reduce((n, d) => n + d.counts.ignored, 0);

  // Teilbar sind neue Excel-Zeilen mit genau einer Zeile, ohne Verknüpfung und ohne Summe, die auf „Hinzufügen“ stehen.
  const splittable = (r: DiffRow) => r.status === 'new' && r.excel !== null && r.excel.totalCents === null
    && r.excel.lines.length === 1 && r.excel.lines[0]!.link === null
    && (decisions[r.key] ?? r.defaultAction) === 'add'
    && !diffs.some((d) => d.rows.some((o) => o.excel?.lines.some((l) => l.link?.startsWith(`${r.month}#${r.excelNr}#`))));

  const visible = sheet.rows.filter((r) => r.status !== 'unchanged');
  const mainRows = visible.filter((r) => r.status !== 'app_changed');
  const appRows = visible.filter((r) => r.status === 'app_changed');
  const visibleBalances = sheet.balances.filter((b) => b.status !== 'unchanged');
  const visibleDeposits = sheet.deposits.filter((b) => b.status !== 'unchanged');

  const shownRows = { bookings: visible, balances: visibleBalances, deposits: visibleDeposits };
  // Reiter gibt es für alles, was in irgendeinem Blatt vorkommt; so springt die Leiste beim Blattwechsel nicht.
  const tabs = (['bookings', 'balances', 'deposits'] as const).filter(
    (name) => name === 'bookings'
      || diffs.some((d) => d[name].some((r) => r.status !== 'unchanged')),
  );
  const tab: Tab = picked !== null && tabs.includes(picked)
    ? picked
    : (tabs.find((name) => shownRows[name].length > 0) ?? 'bookings');

  // Die Sammelaktion wirkt nur auf den sichtbaren Reiter.
  const bulkChoices: MenuChoice<DiffAction | ''>[] = [
    ...new Set(shownRows[tab].flatMap((r) => r.allowed)),
  ].map((action) => ({ value: action, label: actionLabel(action, false) }));

  const onBulk = (action: DiffAction | '') => {
    if (action === '') return;
    const result = bulkDecisions(
      { ...sheet, rows: tab === 'bookings' ? sheet.rows : [], balances: tab === 'balances' ? sheet.balances : [], deposits: tab === 'deposits' ? sheet.deposits : [] },
      action,
    );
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
            {r.split && <span className="review-tag">{t('import.split.done')}</span>}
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
                {splittable(r) && (
                  <button type="button" className="btn with-icon" onClick={() => setSplitKey(r.key)}>
                    <Icon name="split" />
                    {splits[r.key] ? t('import.split.parts', { n: splits[r.key]!.length }) : t('import.split.action')}
                  </button>
                )}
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

  const splitRow = sheet.rows.find((r) => r.key === splitKey);
  const splitLine = splitRow?.excel?.lines[0];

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
        <div className="review-bar">
          {tabs.length > 1 && (
            <Segmented
              label={t('import.tab.label')}
              value={tab}
              onChange={(next) => {
                setPicked(next);
                setBulkSkipped(null);
              }}
              choices={tabs.map((name) => ({
                value: name,
                label: (
                  <span className="review-tab">
                    {t(TAB_KEYS[name])}
                    <span className="review-tab-n">{shownRows[name].length}</span>
                    {shownRows[name].some(isOpen) && <span className="review-tab-open" role="img" aria-label={t('import.tab.open')} />}
                  </span>
                ),
              }))}
            />
          )}
          {bulkChoices.length > 0 && (
            <div className="review-action review-action-head">
              <SelectMenu label={t('import.bulk.label')} value="" choices={bulkChoices} onChange={onBulk} />
            </div>
          )}
        </div>
        <div className="review-panel" key={tab}>
        {shownRows[tab].length === 0 && <p className="review-card review-empty">{t('import.tab.empty')}</p>}
        {tab === 'bookings' && visible.length > 0 && (
        <div className="review-card">
        <table className="import-table review-table">
          <thead>
            <tr>
              <th className="mark">{t('import.col.mark')}</th>
              <th className="rn">{t('import.col.nr')}</th>
              <th>{t('import.col.text')}</th>
              <th className="cat">{t('import.col.category')}</th>
              <th className="amount">{t('import.col.amount')}</th>
              <th className="act" />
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
        )}
        {tab === 'balances' && (
          <BalanceReview
            balances={sheet.balances}
            decisions={decisions}
            onDecide={onDecide}
            title={t('import.balances.title')}
            nameLabel={t('import.balances.account')}
          />
        )}
        {tab === 'deposits' && (
          <BalanceReview
            balances={sheet.deposits}
            decisions={decisions}
            onDecide={onDecide}
            title={t('import.deposits')}
            nameLabel={t('import.deposit.excel')}
            isDeposit
            kinds={kinds}
            onKind={onKind}
            assignments={assignments}
            onAssign={onAssign}
          />
        )}
        </div>
        {bulkSkipped !== null && <p className="review-hint">{t('import.bulk.skipped', { n: bulkSkipped })}</p>}
      </section>

      {splitRow?.excel && splitLine && (
        <SplitRowDialog
          cents={splitLine.cents}
          text={splitRow.excel.text}
          categoryId={typeof splitLine.category === 'number' ? splitLine.category : null}
          categories={lookups.categories}
          initial={splits[splitRow.key]}
          onSave={(parts) => {
            onSplit(splitRow.key, parts);
            setSplitKey(null);
          }}
          onClose={() => setSplitKey(null)}
        />
      )}

      <footer className="review-foot">
        <span>{t('import.hidden', { n: hidden, m: ignored })}</span>
        {openConflicts > 0 && (
          <span className="review-warn review-open"><Icon name="alert" />{t('import.conflictsOpen', { n: openConflicts })}</span>
        )}
        {onBack && <button type="button" className="btn" onClick={onBack}>{t('import.back')}</button>}
        <button type="button" className="btn primary with-icon" disabled={openConflicts > 0} onClick={onNext}>
          {t('import.next')}<Icon name="chevron" />
        </button>
      </footer>
    </div>
  );
}
