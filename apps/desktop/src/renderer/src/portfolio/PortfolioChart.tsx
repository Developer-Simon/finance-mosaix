import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { PortfolioMonth } from '@mosaix/core';
import { t } from '../i18n';
import { Chart } from '../reports/Chart';
import { usePalette } from '../reports/chartTheme';
import { PLOT, indexAt, scaleOf, yOf, type Scale } from '../reports/wealthModel';
import { barsOf, performanceOf, portfolioOption, type Filters, type View } from './chartModel';

/** So lange nach dem ersten Anzeigen darf ECharts animieren. */
const ENTER_MS = 900;
const PLOT_WIDTH_OFFSET = PLOT.left + PLOT.right;

/** Position in der Zeichenfläche als CSS-Ausdruck; `frac` ist der Anteil der Plotbreite (0 bis 1). */
const xAt = (frac: number): string => `calc(${PLOT.left}px + (100% - ${PLOT_WIDTH_OFFSET}px) * ${frac})`;

/** Breite einer von `n` Spalten als CSS-Ausdruck. */
const colWidth = (n: number): string => `calc((100% - ${PLOT_WIDTH_OFFSET}px) / ${n})`;

/** Werte der Linien eines Monats; Balken gibt es hier nicht. */
function linePoints(m: PortfolioMonth, view: View, f: Filters): number[] {
  if (view === 'value') return [m.valueCents, m.investCents];
  if (view === 'performance') {
    const total = performanceOf(m.performance, f).totalCents;
    return f.sales || f.dividends ? [total, m.performance.gainCents] : [total];
  }
  return [];
}

/** Skala über alle Linienwerte und alle Stapel der sichtbaren Monate. */
function scaleFor(all: PortfolioMonth[], months: PortfolioMonth[], view: View, f: Filters): Scale {
  const names = new Set(months.map((m) => m.month));
  let high = 0;
  let low = 0;
  for (const m of months) {
    for (const v of linePoints(m, view, f)) {
      high = Math.max(high, v);
      low = Math.min(low, v);
    }
  }
  if (view !== 'value') {
    const key = view === 'dividends' ? 'dividends' : 'performance';
    for (const bar of barsOf(all, key, f)) {
      if (!names.has(bar.month)) continue;
      const pos = bar.parts.filter((p) => p.cents > 0).reduce((s, p) => s + p.cents, 0);
      const neg = bar.parts.filter((p) => p.cents < 0).reduce((s, p) => s + p.cents, 0);
      high = Math.max(high, pos);
      low = Math.min(low, neg);
    }
  }
  return scaleOf(high, low);
}

export interface PortfolioChartProps {
  /** Alle Monate; Tastatur und Balken rechnen mit ihnen. */
  all: PortfolioMonth[];
  /** Die gezeigten Monate, also der Zeitraum. */
  months: PortfolioMonth[];
  view: View;
  bars: boolean;
  filters: Filters;
  /** Gewählter Monat, mit Band und Fadenkreuz. */
  selected: string;
  /** Text für die Auswahl, etwa Monat und Betrag. */
  label: string;
  /** Monat unter dem Zeiger, null außerhalb. */
  onHot?(month: string | null): void;
  /** Mit onPick sind Klick und Pfeiltasten aktiv. */
  onPick?(month: string): void;
}

/** Diagramm der Seite: Linien oder Balken übereinander, mit Zeigerschicht wie auf der Seite „Vermögen“. */
export function PortfolioChart({ all, months, view, bars, filters, selected, label, onHot, onPick }: PortfolioChartProps): ReactNode {
  const palette = usePalette();
  const [hot, setHot] = useState<string | null>(null);
  const hotRef = useRef<string | null>(null);

  // Beim ersten Anzeigen wachsen Balken und Linien; danach bewegt sich nichts mehr.
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setEntering(false), ENTER_MS);
    return () => clearTimeout(id);
  }, []);

  const barsOn = view === 'dividends' || (view === 'performance' && bars);
  const scale = useMemo(() => scaleFor(all, months, view, filters), [all, months, view, filters]);
  const linesOption = useMemo(
    () => portfolioOption({ all, months, view, bars: false, filters, palette, scale, entering }),
    [all, months, view, filters, palette, scale, entering],
  );
  const barsOption = useMemo(
    () => portfolioOption({ all, months, view, bars: true, filters, palette, scale, entering }),
    [all, months, view, filters, palette, scale, entering],
  );

  const count = months.length;
  const selectedIndex = months.findIndex((m) => m.month === selected);
  const allIndex = all.findIndex((m) => m.month === selected);
  const hotIndex = hot === null ? -1 : months.findIndex((m) => m.month === hot);
  const hotMonth = hotIndex >= 0 ? months[hotIndex]! : null;
  const hotCenter = hotIndex >= 0 ? xAt((hotIndex + 0.5) / count) : '';

  const setHotMonth = (month: string | null) => {
    if (month === hotRef.current) return;
    hotRef.current = month;
    setHot(month);
    onHot?.(month);
  };

  const monthAt = (event: PointerEvent<HTMLDivElement>): string | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    const index = indexAt(event.clientX - rect.left, rect.width, count);
    return index === null ? null : months[index]!.month;
  };

  const onClick = (event: PointerEvent<HTMLDivElement>) => {
    const month = monthAt(event);
    if (month !== null && onPick) onPick(month);
  };

  // Die Tastatur geht über alle Monate, auch außerhalb des Zeitraums.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onPick || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (step === 0 || allIndex < 0) return;
    const next = allIndex + step;
    if (next < 0 || next >= all.length) return;
    event.preventDefault();
    // Mit der Tastatur verlässt der Zeiger den Monat, wie auf der Seite „Vermögen“.
    setHotMonth(null);
    onPick(all[next]!.month);
  };

  /** Punkte am Fadenkreuz, in den Farben der Linien. */
  const dots = (m: PortfolioMonth): { cents: number; color: string }[] => {
    if (view === 'value') return [{ cents: m.valueCents, color: palette.depot }, { cents: m.investCents, color: palette.compare }];
    if (view === 'performance') {
      const total = performanceOf(m.performance, filters).totalCents;
      return filters.sales || filters.dividends
        ? [{ cents: total, color: palette.depot }, { cents: m.performance.gainCents, color: palette.compare }]
        : [{ cents: total, color: palette.depot }];
    }
    return [];
  };

  const chartLabel = `${t(view === 'value' ? 'portfolio.chart.value' : view === 'performance' ? 'portfolio.chart.performance' : 'portfolio.chart.dividends')}. ${t('portfolio.chart.keys')}`;

  return (
    <div className="wl-plot pf-plot">
      <div
        className="wl-stage"
        tabIndex={onPick ? 0 : undefined}
        role={onPick ? 'slider' : undefined}
        aria-label={onPick ? t('portfolio.stage') : undefined}
        aria-valuemin={onPick ? 0 : undefined}
        aria-valuemax={onPick ? all.length - 1 : undefined}
        aria-valuenow={onPick ? Math.max(0, allIndex) : undefined}
        aria-valuetext={onPick ? label : undefined}
        onPointerMove={(e) => setHotMonth(monthAt(e))}
        onPointerDown={(e) => setHotMonth(monthAt(e))}
        onClick={onClick}
        onPointerLeave={() => setHotMonth(null)}
        onKeyDown={onKeyDown}
      >
        {selectedIndex >= 0 && (
          <div className="wl-band" style={{ left: `calc(${xAt(selectedIndex / count)} + 1px)`, width: `calc(${colWidth(count)} - 2px)` }} />
        )}
        {barsOn && hotIndex >= 0 && (
          <div className="wl-band" style={{ left: `calc(${xAt(hotIndex / count)} + 1px)`, width: `calc(${colWidth(count)} - 2px)` }} />
        )}

        {/* Bei jedem Ansichtswechsel blendet die Fläche neu ein; die Zahlen im Kopf bleiben stehen. */}
        <div key={view} className="pf-swap">
          <div className={`wl-layer${barsOn ? ' on' : ''}`} aria-hidden={!barsOn}>
            <Chart option={barsOption} ariaLabel={chartLabel} height={PLOT.height} />
          </div>
          <div className={`wl-layer${barsOn ? '' : ' on'}`} aria-hidden={barsOn}>
            <Chart option={linesOption} ariaLabel={chartLabel} height={PLOT.height} />
          </div>
        </div>

        {!barsOn && hotMonth && (
          <>
            <div className="wl-cross" style={{ left: hotCenter }} />
            {dots(hotMonth).map((d, i) => (
              <div key={i} className="wl-pt" style={{ left: hotCenter, top: yOf(d.cents, scale), background: d.color }} />
            ))}
          </>
        )}
      </div>
    </div>
  );
}
