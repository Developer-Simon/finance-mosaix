import type { EChartsCoreOption } from 'echarts/core';
import type { WealthChange, WealthPoint } from '@mosaix/core';
import { monthsBetween } from '@mosaix/core/months';
import { getLocale } from '../i18n';
import type { Palette } from './chartTheme';
import { formatEuroWhole } from './format';

export type WealthKind = 'bars' | 'lines';
export type ChangeKey = 'saved' | 'interest' | 'price' | 'invested' | 'transfer' | 'new' | 'unexplained';

/** Maße der Zeichenfläche in Pixel. */
export const PLOT = { height: 250, left: 66, right: 8, top: 14, bottom: 26 } as const;

export interface Scale {
  min: number;
  max: number;
  step: number;
}

export interface ChangeRow {
  key: ChangeKey;
  cents: number;
  /** Linker Rand des Balkens in Prozent der Spanne. */
  left: number;
  /** Breite des Balkens in Prozent der Spanne. */
  width: number;
}

const STEP_FACTORS = [1, 2, 2.5, 5];
const MIN_STEP = 1_000;
const MAX_SECTIONS = 5;
const FALLBACK_SCALE: Scale = { min: 0, max: 100_000, step: 20_000 };

/** Schraffur für fortgeschriebene Beträge, wie in deposits/chartModel.ts. */
const HATCH = { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: -Math.PI / 4 };

export type LayerId = 'cash' | 'savings' | 'deposit' | 'portfolio';

/** Schichten ohne Depot, von unten nach oben. Feste Konstanten, damit `layersOf` für gleiche Eingabe dieselbe Referenz liefert. */
const LAYERS_WITHOUT_PORTFOLIO: readonly LayerId[] = ['cash', 'savings', 'deposit'];
/** Alle Schichten, von unten nach oben; untere Schichten liegen mit höherem z oben. */
const LAYERS_WITH_PORTFOLIO: readonly LayerId[] = [...LAYERS_WITHOUT_PORTFOLIO, 'portfolio'];
const Z: Record<LayerId, number> = { cash: 4, savings: 3, deposit: 2, portfolio: 1 };

/** Schichten von unten nach oben; das Depot nur, wenn das Buch eins hat. */
export function layersOf(hasPortfolio: boolean): readonly LayerId[] {
  return hasPortfolio ? LAYERS_WITH_PORTFOLIO : LAYERS_WITHOUT_PORTFOLIO;
}

const CHANGE_FIELDS: [ChangeKey, keyof WealthChange][] = [
  ['saved', 'savedCents'],
  ['interest', 'interestCents'],
  ['price', 'priceCents'],
  ['invested', 'investedCents'],
  ['transfer', 'transferCents'],
  ['new', 'newCents'],
  ['unexplained', 'unexplainedCents'],
];

/** Punkt des Diagramms; `empty` steht für einen Monat ohne Stände, `future` liegt nach dem laufenden Monat und schreibt den letzten Stand fort. */
export type ChartPoint = WealthPoint & { empty?: boolean; future?: boolean };

/** Alle Monate des Zeitraums, wie in den anderen Diagrammen: vor dem ersten Stand 0, nach `today` der letzte Stand fortgeschrieben. */
export function fillRange(points: WealthPoint[], from: string, to: string, today: string): ChartPoint[] {
  const known = new Map(points.map((p) => [p.month, p]));
  const first = points[0]?.month;
  return monthsBetween(from, to).flatMap((month): ChartPoint[] => {
    const point = known.get(month);
    if (point) return [point];
    // Ab dem ersten Stand liefert der Bericht jeden Monat bis heute; ergänzt wird nur davor und danach.
    const future = month > today;
    if (!future && first !== undefined && month > first) return [];
    const last = points[points.length - 1];
    if (future && last) {
      return [{ ...last, month, cashCarried: true, savingsCarried: true, deltaCents: null, items: [], future }];
    }
    return [{
      month, cashCents: 0, savingsCents: 0, depositCents: 0, cashCarried: false, savingsCarried: false,
      portfolioCents: 0, portfolio: { positions: 0, carriedPrices: 0, unpriced: 0 },
      deltaCents: null, averageExpenseCents: null, items: [], empty: true, future,
    }];
  });
}

export const wealthTotal = (p: WealthPoint): number => p.cashCents + p.savingsCents + p.depositCents + p.portfolioCents;

/** Betrag je Schicht eines Monats. */
export const centsOf = (p: WealthPoint, id: LayerId): number =>
  id === 'cash' ? p.cashCents : id === 'savings' ? p.savingsCents : id === 'deposit' ? p.depositCents : p.portfolioCents;

/** Fortgeschrieben je Schicht; Festgeld wird im Monatspunkt nicht als fortgeschrieben geführt, außer in künftigen Monaten. Im Depot gilt ein fehlender Kurs als fortgeschrieben. */
export const carriedOf = (p: ChartPoint, id: LayerId): boolean => {
  if (p.future === true) return true;
  if (id === 'cash') return p.cashCarried;
  if (id === 'savings') return p.savingsCarried;
  if (id === 'deposit') return false;
  return p.portfolio.carriedPrices + p.portfolio.unpriced > 0;
};

/** Anteil je Schicht an der Summe, nur Schichten mit Betrag ungleich 0, von unten nach oben. Null in allen Zeilen, sobald eine Schicht negativ ist. */
export function wealthShares(p: WealthPoint): { id: LayerId; cents: number; share: number | null }[] {
  const rows = LAYERS_WITH_PORTFOLIO
    .map((id) => ({ id, cents: centsOf(p, id) }))
    .filter((row) => row.cents !== 0);
  const total = wealthTotal(p);
  const negative = rows.some((row) => row.cents < 0);
  return rows.map((row) => ({ ...row, share: negative ? null : row.cents / total }));
}

/** Farbe je Schicht aus der Palette. */
export function layerColor(palette: Palette, id: LayerId): string {
  return id === 'cash' ? palette.cash : id === 'savings' ? palette.liquid : id === 'deposit' ? palette.fixed : palette.depot;
}

/** Ordinalzahl eines Monats, damit Abstände zwischen Monaten zählen. */
const ordinal = (month: string): number => {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return year * 12 + index;
};

/** Skala mit runden Schritten für den höchsten positiven und den tiefsten negativen Stand; der kleinste Schritt, bei dem höchstens fünf Abschnitte entstehen. */
export function scaleOf(high: number, low: number): Scale {
  if (high === 0 && low === 0) return FALLBACK_SCALE;

  for (let decade = MIN_STEP; ; decade *= 10) {
    for (const factor of STEP_FACTORS) {
      const step = decade * factor;
      const up = Math.ceil(high / step);
      const down = Math.ceil(-low / step);
      if (up + down <= MAX_SECTIONS) {
        return { min: down === 0 ? 0 : -down * step, max: up * step, step };
      }
    }
  }
}

/** Skala über alle Schichtsummen der Punkte. */
export function wealthScale(points: WealthPoint[]): Scale {
  let high = 0;
  let low = 0;
  for (const p of points) {
    const layers = LAYERS_WITH_PORTFOLIO.map((id) => centsOf(p, id));
    high = Math.max(high, layers.filter((c) => c > 0).reduce((a, b) => a + b, 0));
    low = Math.min(low, layers.filter((c) => c < 0).reduce((a, b) => a + b, 0));
  }
  return scaleOf(high, low);
}

/** Pixel von oben für einen Betrag. */
export function yOf(cents: number, scale: Scale): number {
  const height = PLOT.height - PLOT.top - PLOT.bottom;
  return PLOT.top + ((scale.max - cents) / (scale.max - scale.min)) * height;
}

/** Monatsindex unter dem Zeiger; null außerhalb der Zeichenfläche. */
export function indexAt(x: number, width: number, count: number): number | null {
  const left = PLOT.left;
  const right = width - PLOT.right;
  if (count <= 0 || x < left || x >= right) return null;
  return Math.min(Math.floor(((x - left) / (right - left)) * count), count - 1);
}

/** Der Punkt des Monats; fehlt er, der nächste gezeigte. */
export function selectedPoint<T extends WealthPoint>(points: T[], month: string): T | null {
  if (points.length === 0) return null;
  const exact = points.find((p) => p.month === month);
  if (exact) return exact;
  const target = ordinal(month);
  return points.reduce((best, p) =>
    Math.abs(ordinal(p.month) - target) < Math.abs(ordinal(best.month) - target) ? p : best,
  );
}

/** Ganze Monate, die Konten und Tagesgeld bei den durchschnittlichen Ausgaben reichen; null ohne Ausgaben oder bei negativem Stand. */
export function reachMonths(p: WealthPoint): number | null {
  const liquid = p.cashCents + p.savingsCents;
  const expense = p.averageExpenseCents;
  if (liquid < 0 || expense === null || expense <= 0) return null;
  return Math.floor(liquid / expense);
}

/** Zeilen der Veränderung als Wasserfall; leere Zeilen entfallen außer „Gespart“ und „Ungeklärt“. */
export function changeRows(change: WealthChange): ChangeRow[] {
  const ends = [0];
  const steps = CHANGE_FIELDS.map(([key, field]) => {
    const cents = change[field] as number;
    const start = ends[ends.length - 1]!;
    ends.push(start + cents);
    return { key, cents, start, end: start + cents };
  });
  const low = Math.min(...ends);
  const span = Math.max(...ends) - low;

  return steps
    .filter((s) => s.cents !== 0 || s.key === 'saved' || s.key === 'unexplained')
    .map((s) => ({
      key: s.key,
      cents: s.cents,
      left: span === 0 ? 0 : ((Math.min(s.start, s.end) - low) / span) * 100,
      width: span === 0 ? 0 : (Math.abs(s.cents) / span) * 100,
    }));
}

/** Monat als Achsenbeschriftung, z. B. „Dez. 26“ oder „Dec 26“. */
function monthLabel(month: string): string {
  const [year, mon] = month.split('-');
  const locale = getLocale() === 'de' ? 'de-DE' : 'en-US';
  return new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit' }).format(
    new Date(Number(year), Number(mon) - 1, 1),
  );
}

/** Monatsachse; der gewählte Monat in Fettschrift, wie in deposits/chartModel.ts. */
function monthAxis(months: string[], selected: string, p: Palette) {
  const current = months.indexOf(selected);
  // Ab 13 Monaten nur jeder zweite Name, vom Ende her; der gewählte Monat bleibt immer lesbar, seine Nachbarn weichen.
  const interval = months.length <= 12
    ? 'auto' as const
    : (i: number) => i === current || ((months.length - 1 - i) % 2 === 0 && (current < 0 || Math.abs(i - current) !== 1));
  return {
    type: 'category' as const,
    data: months,
    axisLabel: {
      interval,
      color: p.textMuted,
      rich: { current: { fontWeight: 'bold' as const, color: p.text } },
      formatter: (value: string) => (value === selected ? `{current|${monthLabel(value)}}` : monthLabel(value)),
    },
    axisLine: { lineStyle: { color: p.line } },
  };
}

/** Diagramm des Vermögens: gestapelte Balken oder Linien je Schicht, Konten unten. */
export function wealthOption(
  points: ChartPoint[],
  kind: WealthKind,
  p: Palette,
  selected: string,
  scale: Scale,
  layers: readonly LayerId[],
  animate = false,
): EChartsCoreOption {
  const base = {
    // Nur beim Betreten der Seite wachsen Balken und Linien.
    animation: animate,
    animationDuration: 500,
    animationEasing: 'cubicOut' as const,
    grid: { left: PLOT.left, right: PLOT.right, top: PLOT.top, bottom: PLOT.bottom, containLabel: false },
    xAxis: monthAxis(points.map((x) => x.month), selected, p),
    yAxis: {
      type: 'value' as const,
      min: scale.min,
      max: scale.max,
      interval: scale.step,
      axisLabel: { color: p.textMuted, formatter: (v: number) => formatEuroWhole(v) },
      splitLine: { lineStyle: { color: p.line } },
    },
  };

  if (kind === 'bars') {
    return {
      ...base,
      series: layers.map((id) => ({
        id,
        type: 'bar' as const,
        stack: 'wealth',
        z: Z[id],
        barMaxWidth: 24,
        barWidth: '60%',
        itemStyle: { color: layerColor(p, id), borderColor: p.surface, borderWidth: 1, borderRadius: 2.5 },
        data: points.map((x) => ({
          value: centsOf(x, id),
          itemStyle: carriedOf(x, id) ? { decal: HATCH } : undefined,
        })),
      })),
    };
  }

  // Linien: je Schicht eine Fläche für den Einzelbetrag, die aufsummierte Linie und, falls fortgeschrieben, die gestrichelte Summe.
  const series: object[] = [];
  layers.forEach((id, index) => {
    const color = layerColor(p, id);
    const below = layers.slice(0, index + 1);
    const sums = points.map((x) => below.reduce((sum, l) => sum + centsOf(x, l), 0));
    const carried = points.map((x) => below.some((l) => carriedOf(x, l)));

    series.push({
      id: `${id}-wash`,
      type: 'line' as const,
      stack: 'wash',
      stackStrategy: 'all' as const,
      z: Z[id],
      symbol: 'none',
      lineStyle: { opacity: 0 },
      areaStyle: { color, opacity: 0.12 },
      data: points.map((x) => centsOf(x, id)),
    });
    if (carried.some(Boolean)) {
      series.push({
        id: `${id}-carried`,
        type: 'line' as const,
        z: Z[id],
        symbol: 'none',
        lineStyle: { color, width: 2, type: [3, 5] },
        data: sums,
      });
    }
    series.push({
      id,
      type: 'line' as const,
      z: Z[id],
      symbol: 'none',
      connectNulls: false,
      lineStyle: { color, width: 2 },
      data: sums.map((sum, i) => (carried[i] ? null : sum)),
    });
  });

  return { ...base, series };
}
