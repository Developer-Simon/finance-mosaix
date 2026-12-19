import type { EChartsCoreOption } from 'echarts/core';
import { beforeEach, describe, expect, test } from 'vitest';
import type { CashFlow } from '@mosaix/core';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';
import { flowPeriod, sankeyData, sankeyOption, type SankeyLink, type SankeyNode } from '../../src/renderer/src/reports/flowModel';
import { setLocale } from '../../src/renderer/src/i18n';

beforeEach(() => setLocale('de'));

const palette: Palette = {
  income: '#0a0',
  expense: '#a00',
  accent: '#00a',
  warn: '#fa0',
  text: '#000',
  textMuted: '#666',
  line: '#ccc',
  series: ['#1', '#2', '#3', '#4', '#5', '#6'],
};

const labels = {
  income: 'Einnahmen',
  reserves: 'Aus Rücklagen',
  saved: 'Gespart',
  invested: 'Investiert',
  kept: 'Behalten',
  uncategorized: 'Ohne Kategorie',
};

// Normalfall: Einnahmen decken alles, Gruppe 7 hat zwei Kinder (eines mit derselben ID wie die Gruppe).
const normal: CashFlow = {
  incomeCents: 385000,
  reservesCents: 0,
  groups: [
    {
      categoryId: 7,
      name: 'Wohnen',
      cents: 112000,
      children: [
        { categoryId: 70, name: 'Miete', cents: 70000 },
        { categoryId: 7, name: 'Nebenkosten', cents: 42000 },
      ],
    },
    { categoryId: 3, name: 'Mobilität', cents: 38000, children: [] },
  ],
  investedCents: 22000,
  keptCents: 213000,
};

// Defizit: Ausgaben über den Einnahmen, Rest aus Rücklagen.
const deficit: CashFlow = {
  incomeCents: 100000,
  reservesCents: 30000,
  groups: [{ categoryId: 7, name: 'Wohnen', cents: 130000, children: [] }],
  investedCents: 0,
  keptCents: 0,
};

// Netto-Verkauf: negative Investition deckt Ausgaben aus Rücklagen, Rest bleibt.
const netSale: CashFlow = {
  incomeCents: 100000,
  reservesCents: 25000,
  groups: [{ categoryId: 3, name: 'Mobilität', cents: 60000, children: [] }],
  investedCents: 0,
  keptCents: 65000,
};

// Erstattung: Ausgabe mit Unterkategorie plus Zeilen ohne Kategorie.
const refund: CashFlow = {
  incomeCents: 50000,
  reservesCents: 0,
  groups: [
    { categoryId: 2, name: 'Lebensmittel', cents: 30000, children: [{ categoryId: 20, name: 'Markt', cents: 30000 }] },
    { categoryId: null, name: 'Ohne Kategorie', cents: 5000, children: [] },
  ],
  investedCents: 0,
  keptCents: 15000,
};

const flows: [string, CashFlow][] = [
  ['Normal', normal],
  ['Defizit', deficit],
  ['Netto-Verkauf', netSale],
  ['Erstattung', refund],
];

const sumWhere = (links: SankeyLink[], pick: (l: SankeyLink) => boolean) =>
  links.filter(pick).reduce((sum, l) => sum + l.value, 0);
const outOf = (links: SankeyLink[], id: string) => sumWhere(links, (l) => l.source === id);
const intoNode = (links: SankeyLink[], id: string) => sumWhere(links, (l) => l.target === id);
const linkBetween = (links: SankeyLink[], source: string, target: string) =>
  links.find((l) => l.source === source && l.target === target);

const sourceIds = ['income', 'reserves'];
const targetValue = (flow: CashFlow, id: string): number => {
  if (id === 'saved') return flow.investedCents + flow.keptCents;
  const group = flow.groups.find((g) => `cat:${g.categoryId ?? 'none'}` === id);
  return group?.cents ?? 0;
};

describe('flowPeriod', () => {
  test('month covers the month itself', () => {
    expect(flowPeriod('2026-06', 'month')).toEqual({ from: '2026-06', to: '2026-06' });
  });

  test('quarter containing the month', () => {
    expect(flowPeriod('2026-06', 'quarter')).toEqual({ from: '2026-04', to: '2026-06' });
    expect(flowPeriod('2026-01', 'quarter')).toEqual({ from: '2026-01', to: '2026-03' });
    expect(flowPeriod('2026-12', 'quarter')).toEqual({ from: '2026-10', to: '2026-12' });
  });

  test('year covers January to December', () => {
    expect(flowPeriod('2026-06', 'year')).toEqual({ from: '2026-01', to: '2026-12' });
  });
});

describe('sankeyData', () => {
  test.each(flows)('%s: every source gives exactly its value and every target gets exactly its value', (_, flow) => {
    const { nodes, links } = sankeyData(flow, new Set(), labels, palette);
    const sources = [
      { id: 'income', value: flow.incomeCents },
      { id: 'reserves', value: flow.reservesCents },
    ];
    for (const source of sources) {
      expect(outOf(links, source.id)).toBe(source.value);
    }
    for (const node of nodes) {
      if (sourceIds.includes(node.name)) continue;
      expect(intoNode(links, node.name)).toBe(targetValue(flow, node.name));
    }
  });

  test.each(flows)('%s: link values are positive, node ids unique, links point to existing nodes', (_, flow) => {
    const { nodes, links } = sankeyData(flow, new Set(['cat:7', 'saved']), labels, palette);
    const names = nodes.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    for (const link of links) {
      expect(link.value).toBeGreaterThan(0);
      expect(names).toContain(link.source);
      expect(names).toContain(link.target);
    }
  });

  test.each(flows)('%s: reserves node only when reservesCents > 0, invested/kept only when > 0', (_, flow) => {
    const { nodes } = sankeyData(flow, new Set(['saved']), labels, palette);
    const names = nodes.map((n) => n.name);
    expect(names.includes('reserves')).toBe(flow.reservesCents > 0);
    expect(names.includes('invested')).toBe(flow.investedCents > 0);
    expect(names.includes('kept')).toBe(flow.keptCents > 0);
  });

  test('collapsed groups have no child nodes', () => {
    const { nodes } = sankeyData(normal, new Set(), labels, palette);
    expect(nodes.map((n) => n.name)).toEqual(['income', 'cat:7', 'cat:3', 'saved']);
  });

  test('income fills targets in order, reserves cover the rest', () => {
    const { links } = sankeyData(deficit, new Set(), labels, palette);
    expect(linkBetween(links, 'income', 'cat:7')?.value).toBe(100000);
    expect(linkBetween(links, 'reserves', 'cat:7')?.value).toBe(30000);
  });

  test('expanded group links to its children with the group sum', () => {
    const { nodes, links } = sankeyData(normal, new Set(['cat:7']), labels, palette);
    expect(linkBetween(links, 'cat:7', 'cat:7:70')?.value).toBe(70000);
    expect(linkBetween(links, 'cat:7', 'cat:7:7')?.value).toBe(42000);
    expect(outOf(links, 'cat:7')).toBe(112000);
    // Quelle → Gruppe bleibt erhalten
    expect(intoNode(links, 'cat:7')).toBe(112000);
    expect(nodes.map((n) => n.name)).toContain('cat:7:7');
  });

  test('expanded saved target links to invested and kept', () => {
    const { links } = sankeyData(normal, new Set(['saved']), labels, palette);
    expect(linkBetween(links, 'saved', 'invested')?.value).toBe(22000);
    expect(linkBetween(links, 'saved', 'kept')?.value).toBe(213000);
    expect(outOf(links, 'saved')).toBe(235000);
    expect(intoNode(links, 'saved')).toBe(235000);
  });

  test('uncategorized group has id cat:none and the uncategorized label', () => {
    const { nodes } = sankeyData(refund, new Set(), labels, palette);
    const node = nodes.find((n) => n.name === 'cat:none');
    expect(node?.label).toContain(labels.uncategorized);
  });

  test('group colors cycle the series palette and income/reserves/saved use their tokens', () => {
    const { nodes } = sankeyData(normal, new Set(), labels, palette);
    const color = (name: string) => nodes.find((n) => n.name === name)?.itemStyle?.color;
    expect(color('income')).toBe(palette.income);
    expect(color('cat:7')).toBe(palette.series[0]);
    expect(color('cat:3')).toBe(palette.series[1]);
    expect(color('saved')).toBe(palette.accent);
  });
});

describe('sankeyOption', () => {
  test('uses adjacency focus for emphasis', () => {
    const data = sankeyData(normal, new Set(), labels, palette);
    const option = sankeyOption(data, palette) as EChartsCoreOption & {
      series: { emphasis?: { focus?: string } }[];
    };
    expect(option.series[0]?.emphasis?.focus).toBe('adjacency');
  });

  test('passes nodes and links through', () => {
    const data = sankeyData(deficit, new Set(), labels, palette);
    const option = sankeyOption(data, palette) as EChartsCoreOption & {
      series: { data: SankeyNode[]; links: SankeyLink[] }[];
    };
    expect(option.series[0]?.data.map((n) => n.name)).toEqual(data.nodes.map((n) => n.name));
    expect(option.series[0]?.links).toEqual(data.links);
  });
});
