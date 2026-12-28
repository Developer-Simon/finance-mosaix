import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { WealthPoint } from '@mosaix/core';
import { t } from '../i18n';
import { monthLabel } from '../deposits/format';
import { Segmented } from '../ui/Segmented';
import { Chart } from './Chart';
import { usePalette, type Palette } from './chartTheme';
import { formatEuro } from './format';
import {
  PLOT,
  indexAt,
  selectedPoint,
  wealthOption,
  wealthScale,
  wealthTotal,
  yOf,
  type ChartPoint,
  type WealthKind,
} from './wealthModel';

const KINDS: WealthKind[] = ['bars', 'lines'];
/** So lange nach dem ersten Anzeigen darf ECharts animieren. */
const ENTER_MS = 900;
const PLOT_WIDTH_OFFSET = PLOT.left + PLOT.right;

/** Position in der Zeichenfläche als CSS-Ausdruck; `frac` ist der Anteil der Plotbreite (0 bis 1), ohne Breite in JavaScript. */
const xAt = (frac: number): string => `calc(${PLOT.left}px + (100% - ${PLOT_WIDTH_OFFSET}px) * ${frac})`;

/** Breite einer von `n` Spalten als CSS-Ausdruck. */
const colWidth = (n: number): string => `calc((100% - ${PLOT_WIDTH_OFFSET}px) / ${n})`;

/** Schichten in der Reihenfolge der Tabelle und des Tooltips. */
const LAYER_KEYS = ['cash', 'savings', 'deposit'] as const;

function layerColor(palette: Palette, key: (typeof LAYER_KEYS)[number]): string {
  return key === 'cash' ? palette.cash : key === 'savings' ? palette.liquid : palette.fixed;
}

function layerAmount(p: WealthPoint, key: (typeof LAYER_KEYS)[number]): number {
  return key === 'cash' ? p.cashCents : key === 'savings' ? p.savingsCents : p.depositCents;
}

const isCarried = (p: WealthPoint): boolean => p.cashCarried || p.savingsCarried;

/** Diagramm des Vermögens: Balken und Linien liegen übereinander, die gewählte Darstellung ist sichtbar. */
export function WealthChart({ points, kind, table, selected, onHot, onPick, tooltip }: {
  points: ChartPoint[];
  kind: WealthKind;
  table: boolean;
  selected: string;
  /** Monat unter dem Zeiger, null außerhalb. */
  onHot?(month: string | null): void;
  /** Mit onPick sind Klick und Pfeiltasten aktiv. */
  onPick?(month: string): void;
  tooltip?: boolean;
}): ReactNode {
  const palette = usePalette();
  const [hot, setHot] = useState<string | null>(null);
  const hotRef = useRef<string | null>(null);

  // Beim ersten Anzeigen wachsen Balken und Linien; danach bewegt sich nichts mehr.
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setEntering(false), ENTER_MS);
    return () => clearTimeout(id);
  }, []);

  const scale = useMemo(() => wealthScale(points), [points]);
  const bars = useMemo(
    () => wealthOption(points, 'bars', palette, selected, scale, entering),
    [points, palette, selected, scale, entering],
  );
  const lines = useMemo(
    () => wealthOption(points, 'lines', palette, selected, scale, entering),
    [points, palette, selected, scale, entering],
  );

  const count = points.length;
  // Künftige Monate stehen nur auf der Achse: nicht wählbar, nicht unter dem Zeiger.
  const past = useMemo(() => points.filter((p) => !p.future), [points]);
  const selectedIndex = (() => {
    const point = selectedPoint(past, selected);
    return point ? points.indexOf(point) : -1;
  })();
  const hotIndex = hot === null ? -1 : points.findIndex((p) => p.month === hot);
  const hasCarried = points.some(isCarried);

  if (table) {
    return (
      <div className="wl-table-wrap">
        <table className="wl-table num">
          <thead>
            <tr>
              <th>{t('wealth.month')}</th>
              {LAYER_KEYS.map((key) => <th key={key}>{t(`wealth.layer.${key}`)}</th>)}
              <th>{t('wealth.sum')}</th>
            </tr>
          </thead>
          <tbody>
            {past.map((p) => (
              <tr key={p.month}>
                <td>
                  {monthLabel(p.month)}
                  {isCarried(p) && <span className="wl-src">{t('wealth.carried')}</span>}
                </td>
                {LAYER_KEYS.map((key) => <td key={key}>{formatEuro(layerAmount(p, key))}</td>)}
                <td>{formatEuro(wealthTotal(p))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const setHotMonth = (month: string | null) => {
    if (month === hotRef.current) return;
    hotRef.current = month;
    setHot(month);
    onHot?.(month);
  };

  const monthAt = (event: PointerEvent<HTMLDivElement>): string | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    const index = indexAt(event.clientX - rect.left, rect.width, count);
    return index === null || points[index]!.future ? null : points[index]!.month;
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => setHotMonth(monthAt(event));

  const onClick = (event: PointerEvent<HTMLDivElement>) => {
    const month = monthAt(event);
    if (month !== null && onPick) onPick(month);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onPick || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (step === 0 || selectedIndex < 0) return;
    const next = selectedIndex + step;
    if (next < 0 || next >= past.length) return;
    event.preventDefault();
    // Mit der Tastatur verlässt der Zeiger den Monat, wie im Entwurf.
    setHotMonth(null);
    onPick(points[next]!.month);
  };

  const hotPoint = hotIndex >= 0 ? points[hotIndex]! : null;
  const hotCenter = hotIndex >= 0 ? xAt((hotIndex + 0.5) / count) : '';
  const caption = [
    kind === 'lines' ? t('wealth.linesHint') : '',
    hasCarried ? t(kind === 'lines' ? 'wealth.carriedLines' : 'wealth.carriedBars') : '',
  ].filter(Boolean).join(' ');

  // Monat und Betrag kommen vom selben Punkt, also dem, der gezeigt wird.
  const shown = selectedIndex >= 0 ? points[selectedIndex]! : null;
  const valueText = shown ? `${monthLabel(shown.month)}, ${formatEuro(wealthTotal(shown))}` : undefined;
  const tipRight = hotIndex >= count / 2;
  // Rechts: linke Kante hinter der rechten Kante der Spalte, +30 px. Gekippt: rechte Kante vor der linken Kante der Spalte, +10 px.
  const tipPlacement = hotIndex < 0
    ? {}
    : tipRight
      ? { right: `calc(100% - ${xAt(hotIndex / count)} - 10px)`, left: 'auto' }
      : { left: `calc(${xAt((hotIndex + 1) / count)} + 30px)`, right: 'auto' };

  return (
    <div className="wl-plot">
      <div
        className="wl-stage"
        data-testid="wealth-stage"
        tabIndex={onPick ? 0 : undefined}
        role={onPick ? 'slider' : undefined}
        aria-label={onPick ? t('wealth.stage') : undefined}
        aria-valuemin={onPick ? 0 : undefined}
        aria-valuemax={onPick ? past.length - 1 : undefined}
        aria-valuenow={onPick ? Math.max(0, selectedIndex) : undefined}
        aria-valuetext={onPick ? valueText : undefined}
        onPointerMove={onPointerMove}
        onPointerDown={(e) => setHotMonth(monthAt(e))}
        onClick={onClick}
        onPointerLeave={() => setHotMonth(null)}
        onKeyDown={onKeyDown}
      >
        {selectedIndex >= 0 && (
          <div className="wl-band" style={{ left: `calc(${xAt(selectedIndex / count)} + 1px)`, width: `calc(${colWidth(count)} - 2px)` }} />
        )}
        {kind === 'bars' && hotIndex >= 0 && (
          <div className="wl-band" style={{ left: `calc(${xAt(hotIndex / count)} + 1px)`, width: `calc(${colWidth(count)} - 2px)` }} />
        )}

        <div className={`wl-layer${kind === 'bars' ? ' on' : ''}`} aria-hidden={kind !== 'bars'}>
          <Chart option={bars} ariaLabel={t('wealth.chart')} height={PLOT.height} />
        </div>
        <div className={`wl-layer${kind === 'lines' ? ' on' : ''}`} aria-hidden={kind !== 'lines'}>
          <Chart option={lines} ariaLabel={t('wealth.chart')} height={PLOT.height} />
        </div>

        {kind === 'lines' && hotPoint && (
          <>
            <div className="wl-cross" style={{ left: hotCenter }} />
            {(['deposit', 'savings', 'cash'] as const).map((key) => {
              const cents = key === 'cash'
                ? hotPoint.cashCents
                : key === 'savings'
                  ? hotPoint.cashCents + hotPoint.savingsCents
                  : wealthTotal(hotPoint);
              return (
                <div
                  key={key}
                  className="wl-pt"
                  style={{ left: hotCenter, top: yOf(cents, scale), background: layerColor(palette, key) }}
                />
              );
            })}
          </>
        )}

        {tooltip && (
          <div
            data-testid="wealth-tip"
            className={`wl-tip${hotPoint ? ' on' : ''}`}
            style={tipPlacement}
          >
            {hotPoint && (
              <>
                <b>{monthLabel(hotPoint.month)}</b>
                {(['deposit', 'savings', 'cash'] as const).map((key) => (
                  <div key={key} className="num">
                    <span>
                      <span className="wl-sw" style={{ background: layerColor(palette, key) }} />
                      {t(`wealth.layer.${key}`)}
                      {key === 'cash' && hotPoint.cashCarried && <span className="wl-src">{t('wealth.carried')}</span>}
                      {key === 'savings' && hotPoint.savingsCarried && <span className="wl-src">{t('wealth.carried')}</span>}
                    </span>
                    <span>{formatEuro(layerAmount(hotPoint, key))}</span>
                  </div>
                ))}
                <div className="num wl-sum">
                  <span>{t('wealth.sum')}</span>
                  <span>{formatEuro(wealthTotal(hotPoint))}</span>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <p className="wl-cap">{caption || '\u00a0'}</p>
    </div>
  );
}

/** Farben der beiden Darstellungen mit den Namen der Schichten. */
export function WealthLegend(): ReactNode {
  const palette = usePalette();
  return (
    <div className="legend">
      {LAYER_KEYS.map((key) => (
        <span key={key}>
          <span className="swatch" style={{ background: layerColor(palette, key) }} />
          {t(`wealth.layer.${key}`)}
        </span>
      ))}
    </div>
  );
}

/** Umschalter für Balken oder Linien und für die Tabelle; eine Darstellung zu wählen verlässt die Tabelle. */
export function WealthKindSwitch({ kind, onKind, table, onTable }: {
  kind: WealthKind;
  onKind(k: WealthKind): void;
  table: boolean;
  onTable(on: boolean): void;
}): ReactNode {
  return (
    <div className="wl-switch">
      <Segmented<WealthKind>
        label={t('wealth.kind')}
        value={kind}
        choices={KINDS.map((k) => ({ value: k, label: t(`wealth.kind.${k}`) }))}
        onChange={(k) => {
          onKind(k);
          if (table) onTable(false);
        }}
      />
      <button type="button" className="btn dep-ghost" aria-pressed={table} onClick={() => onTable(!table)}>
        {table ? t('deposits.asChart') : t('deposits.asTable')}
      </button>
    </div>
  );
}
