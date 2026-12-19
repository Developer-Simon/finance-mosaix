import { useMemo, useState } from 'react';
import type { CashFlow, CategoryNode } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import type { ReportsApi } from '../api/reports';
import { t, useLocale } from '../i18n';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { CATEGORY_COLOR_VARS, categoryColorVar } from '../ui/categoryColors';
import { Segmented } from '../ui/Segmented';
import { Chart, type ChartClick } from './Chart';
import { usePalette, type Palette } from './chartTheme';
import { formatEuro } from './format';
import { flowPeriod, sankeyData, sankeyOption, type FlowUnit } from './flowModel';
import { useCategoryTree } from './useCategoryTree';
import { useReport } from './useReport';

const CHART_HEIGHT = 360;
const UNITS: FlowUnit[] = ['month', 'quarter', 'year'];

/** Zahlen des Zeitraums als Text, damit das Diagramm nicht die einzige Quelle der Zahlen ist. */
function Totals({ flow }: { flow: CashFlow }) {
  const expense = flow.groups.reduce((sum, group) => sum + group.cents, 0);
  const saved = flow.investedCents + flow.keptCents;
  return (
    <div className="kpi-row">
      <div className="kpi">
        <div className="label">{t('reports.series.income')}</div>
        <div className="value income"><AnimatedNumber value={flow.incomeCents} format={formatEuro} /></div>
      </div>
      <div className="kpi">
        <div className="label">{t('flow.reserves')}</div>
        <div className="value"><AnimatedNumber value={flow.reservesCents} format={formatEuro} /></div>
      </div>
      <div className="kpi">
        <div className="label">{t('flow.expense')}</div>
        <div className="value expense"><AnimatedNumber value={expense} format={formatEuro} /></div>
      </div>
      <div className="kpi">
        <div className="label">{t('flow.saved')}</div>
        <div className="value"><AnimatedNumber value={saved} format={formatEuro} /></div>
      </div>
    </div>
  );
}

interface TextItem { id: string; label: string; cents: number }
interface TextTarget extends TextItem { children: TextItem[] }

/** Dieselben Ziele wie im Diagramm, als Text: Ausgaben-Gruppen und „Gespart“ mit Kindern. */
function textTargets(flow: CashFlow): TextTarget[] {
  const uncategorized = t('reports.uncategorized');
  const targets: TextTarget[] = [];
  for (const group of flow.groups) {
    if (group.cents <= 0) continue;
    const id = `cat:${group.categoryId ?? 'none'}`;
    targets.push({
      id,
      label: group.categoryId === null ? uncategorized : group.name,
      cents: group.cents,
      children: group.children
        .filter((child) => child.cents > 0)
        .map((child) => ({
          id: `${id}:${child.categoryId ?? 'none'}`,
          label: child.categoryId === null ? uncategorized : child.name,
          cents: child.cents,
        })),
    });
  }
  const saved = flow.investedCents + flow.keptCents;
  if (saved > 0) {
    targets.push({
      id: 'saved',
      label: t('flow.saved'),
      cents: saved,
      children: [
        { id: 'invested', label: t('flow.invested'), cents: flow.investedCents },
        { id: 'kept', label: t('flow.kept'), cents: flow.keptCents },
      ].filter((child) => child.cents > 0),
    });
  }
  return targets;
}

/** Ziele mit Kindern sind Schaltflächen (Tastatur), die Kinder stehen danach als Text mit Beträgen. */
function TargetList({ flow, expanded, onToggle }: {
  flow: CashFlow;
  expanded: ReadonlySet<string>;
  onToggle(id: string): void;
}) {
  return (
    <ul className="breakdown" aria-label={t('flow.targets')}>
      {textTargets(flow).map((target) => {
        const expandable = target.children.length > 0;
        const open = expandable && expanded.has(target.id);
        return (
          <li key={target.id}>
            <div className="crumb-row">
              {expandable ? (
                <button type="button" className="crumb" aria-expanded={open} onClick={() => onToggle(target.id)}>
                  {target.label}
                </button>
              ) : (
                <span className="crumb-name">{target.label}</span>
              )}
              <span className="amount"><AnimatedNumber value={target.cents} format={formatEuro} /></span>
            </div>
            {expandable && (
              <div className={open ? 'collapse open' : 'collapse'} aria-hidden={!open}>
              <ul>
                {target.children.map((child) => (
                  <li key={child.id} className="crumb-child">
                    <div className="crumb-row">
                      <span className="crumb-name">{child.label}</span>
                      <span className="amount"><AnimatedNumber value={child.cents} format={formatEuro} /></span>
                    </div>
                  </li>
                ))}
              </ul>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Farbe einer Hauptkategorie aus den Diagrammfarben; ohne bekannte Kategorie `textMuted`. */
function seriesColor(categoryId: number | null, tree: CategoryNode[], palette: Palette): string {
  const variable = categoryColorVar(categoryId, tree);
  const index = variable === null ? -1 : CATEGORY_COLOR_VARS.indexOf(variable as (typeof CATEGORY_COLOR_VARS)[number]);
  return palette.series[index] ?? palette.textMuted;
}

/** Gruppen und „Gespart“ sind klickbar; Unterkategorien nicht. */
const isExpandable = (name: string) => name === 'saved' || (name.startsWith('cat:') && name.split(':').length === 2);

export function FlowScreen({ api, ledger, month }: { api: ReportsApi; ledger: LedgerApi; month: string }) {
  const locale = useLocale();
  const palette = usePalette();
  const tree = useCategoryTree(ledger);
  const [unit, setUnit] = useState<FlowUnit>('month');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const { from, to } = useMemo(() => flowPeriod(month, unit), [month, unit]);
  const { data: flow, error } = useReport(() => api.flow({ from, to }), [api, from, to]);

  const option = useMemo(
    () => (flow
      ? sankeyOption(
        sankeyData(flow, expanded, {
          income: t('reports.series.income'),
          reserves: t('flow.reserves'),
          saved: t('flow.saved'),
          invested: t('flow.invested'),
          kept: t('flow.kept'),
          uncategorized: t('reports.uncategorized'),
        }, palette, (categoryId) => seriesColor(categoryId, tree, palette)),
        palette,
      )
      : null),
    // locale: the node labels are translated when the option is built.
    [flow, expanded, palette, locale, tree],
  );

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Ein Band heißt „quelle > ziel“: es schaltet die Kategorie, zu der es führt bzw. aus der es kommt.
  const onClick = (p: ChartClick) => {
    const id = p.name.split(' > ').find(isExpandable);
    if (id) toggle(id);
  };

  const empty = flow !== null && flow.incomeCents === 0 && flow.reservesCents === 0
    && flow.groups.length === 0 && flow.investedCents === 0 && flow.keptCents === 0;

  return (
    <div className="reports">
      <div className="selectors">
        <Segmented<FlowUnit>
          label={t('flow.unit.label')}
          value={unit}
          choices={UNITS.map((u) => ({ value: u, label: t(`flow.unit.${u}`) }))}
          onChange={setUnit}
        />
      </div>

      {error ? (
        <p className="hint" role="alert">{error}</p>
      ) : !flow || !option ? null : empty ? (
        <p className="empty">{t('reports.empty')}</p>
      ) : (
        <>
          <Totals flow={flow} />
          <section className="card">
            <h2>{t('flow.chart')}</h2>
            <Chart
              option={option}
              ariaLabel={t('flow.chart')}
              height={CHART_HEIGHT}
              onClick={onClick}
              morphKey={[...expanded].sort().join()}
            />
            <TargetList flow={flow} expanded={expanded} onToggle={toggle} />
            {flow.reservesCents > 0 && <p className="hint">{t('flow.reserveHint')}</p>}
          </section>
        </>
      )}
    </div>
  );
}
