import type { EChartsCoreOption } from 'echarts/core';
import type { CashFlow } from '@mosaix/core';
import type { Palette } from './chartTheme';
import { formatEuro } from './format';

export type FlowUnit = 'month' | 'quarter' | 'year';

const pad = (n: number) => String(n).padStart(2, '0');

/** Monatsbereich für Monat, Quartal (des Monats) oder Jahr; Grenzen inklusive. */
export function flowPeriod(month: string, unit: FlowUnit): { from: string; to: string } {
  const [year, monthNo] = month.split('-').map(Number) as [number, number];
  if (unit === 'year') return { from: `${year}-01`, to: `${year}-12` };
  if (unit === 'month') return { from: month, to: month };
  const first = Math.floor((monthNo - 1) / 3) * 3 + 1;
  const last = first + 2;
  return { from: `${year}-${pad(first)}`, to: `${year}-${pad(last)}` };
}

export interface SankeyNode {
  /** eindeutige ID */
  name: string;
  /** Beschriftung mit Betrag */
  label: string;
  /** Beschriftung ohne Betrag, für Verbindungs-Tooltips */
  plain: string;
  itemStyle?: { color: string };
}

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

export interface SankeyLabels {
  income: string;
  reserves: string;
  saved: string;
  invested: string;
  kept: string;
  uncategorized: string;
}

interface Child {
  id: string;
  plain: string;
  cents: number;
  color: string;
}

interface Target {
  id: string;
  label: string;
  cents: number;
  color: string;
  children: Child[];
}

const withAmount = (label: string, cents: number) => `${label}: ${formatEuro(cents)}`;

/**
 * Knoten und Verbindungen des Geldflusses.
 * Quellen (Einnahmen, Rücklagen) füllen die Ziele der Reihe nach; Rücklagen decken den Rest.
 * Aufgeklappte Ziele (`expanded`: Gruppen-IDs `cat:<id|none>` bzw. `saved`) verteilen ihren Wert auf Kinder.
 * Die Farbe einer Kategorie kommt aus `colorOf`; ohne Kategorie gilt `p.textMuted`.
 */
export function sankeyData(
  flow: CashFlow,
  expanded: ReadonlySet<string>,
  labels: SankeyLabels,
  p: Palette,
  colorOf: (categoryId: number | null) => string,
): { nodes: SankeyNode[]; links: SankeyLink[] } {
  const targets: Target[] = [];

  flow.groups
    .filter((group) => group.cents > 0)
    .forEach((group) => {
      const gid = group.categoryId ?? 'none';
      const id = `cat:${gid}`;
      const color = group.categoryId === null ? p.textMuted : colorOf(group.categoryId);
      const groupLabel = group.categoryId === null ? labels.uncategorized : group.name;
      const children: Child[] = expanded.has(id)
        ? group.children
            .filter((child) => child.cents > 0)
            .map((child) => ({
              id: `${id}:${child.categoryId ?? 'none'}`,
              plain: child.categoryId === null ? labels.uncategorized : child.name,
              cents: child.cents,
              color,
            }))
        : [];
      targets.push({ id, label: groupLabel, cents: group.cents, color, children });
    });

  const savedCents = flow.investedCents + flow.keptCents;
  if (savedCents > 0) {
    const children: Child[] = expanded.has('saved')
      ? [
          { id: 'invested', plain: labels.invested, cents: flow.investedCents, color: p.accent },
          { id: 'kept', plain: labels.kept, cents: flow.keptCents, color: p.accent },
        ].filter((child) => child.cents > 0)
      : [];
    targets.push({ id: 'saved', label: labels.saved, cents: savedCents, color: p.accent, children });
  }

  const nodes: SankeyNode[] = [];
  const links: SankeyLink[] = [];
  const addNode = (name: string, plain: string, cents: number, color: string) =>
    nodes.push({ name, label: withAmount(plain, cents), plain, itemStyle: { color } });

  if (flow.incomeCents > 0) addNode('income', labels.income, flow.incomeCents, p.income);
  if (flow.reservesCents > 0) addNode('reserves', labels.reserves, flow.reservesCents, p.warn);

  let incomeLeft = flow.incomeCents;
  for (const target of targets) {
    addNode(target.id, target.label, target.cents, target.color);
    const fromIncome = Math.min(Math.max(incomeLeft, 0), target.cents);
    const fromReserves = target.cents - fromIncome;
    incomeLeft -= fromIncome;
    if (fromIncome > 0) links.push({ source: 'income', target: target.id, value: fromIncome });
    if (fromReserves > 0) links.push({ source: 'reserves', target: target.id, value: fromReserves });
  }

  for (const target of targets) {
    for (const child of target.children) {
      addNode(child.id, child.plain, child.cents, child.color);
      links.push({ source: target.id, target: child.id, value: child.cents });
    }
  }

  return { nodes, links };
}

/** Sankey mit Hervorhebung der Verbindungen des gezeigten Knotens; ohne Animation. */
export function sankeyOption(data: ReturnType<typeof sankeyData>, p: Palette): EChartsCoreOption {
  const byId = new Map(data.nodes.map((node) => [node.name, node]));
  const labelOf = (params: { name?: string }) => byId.get(params.name ?? '')?.label ?? '';
  // ECharts nennt eine Verbindung „Quelle > Ziel“; im Tooltip stehen die Namen ohne Betrag.
  const edgeText = (params: { name?: string; value?: unknown; dataType?: string }) => {
    if (params.dataType !== 'edge') return labelOf(params);
    const [source = '', target = ''] = (params.name ?? '').split(' > ');
    const plainOf = (id: string) => byId.get(id)?.plain ?? '';
    return `${plainOf(source)} → ${plainOf(target)}: ${formatEuro(Number(params.value))}`;
  };

  return {
    animation: false,
    tooltip: { trigger: 'item', formatter: edgeText },
    series: [
      {
        type: 'sankey' as const,
        left: 8,
        right: 180,
        top: 8,
        bottom: 8,
        draggable: false,
        nodeWidth: 12,
        nodeGap: 8,
        data: data.nodes,
        links: data.links,
        lineStyle: { color: 'source', opacity: 0.4 },
        label: { color: p.text, formatter: labelOf, overflow: 'truncate', width: 170 },
        emphasis: { focus: 'adjacency' },
        blur: { itemStyle: { opacity: 0.25 }, lineStyle: { opacity: 0.08 } },
      },
    ],
  };
}
