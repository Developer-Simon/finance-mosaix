import type { EChartsCoreOption } from 'echarts/core';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { CashFlow, CategoryNode } from '@mosaix/core';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { ReportsApi } from '../../src/renderer/src/api/reports';
import type { Palette } from '../../src/renderer/src/reports/chartTheme';
import { formatEuro } from '../../src/renderer/src/reports/format';
import { flowPeriod, sankeyData, sankeyOption, type SankeyLink, type SankeyNode } from '../../src/renderer/src/reports/flowModel';
import { FlowScreen } from '../../src/renderer/src/reports/FlowScreen';
import { setLocale, t } from '../../src/renderer/src/i18n';

beforeEach(() => setLocale('de'));

const chartProps = vi.hoisted(() => ({
  last: null as null | { ariaLabel: string; option: unknown; onClick?: (p: { name: string; dataIndex: number }) => void },
}));
vi.mock('../../src/renderer/src/reports/Chart', () => ({
  Chart: (props: { ariaLabel: string; option: unknown; onClick?: (p: { name: string; dataIndex: number }) => void }) => {
    chartProps.last = props;
    return <div role="img" aria-label={props.ariaLabel} />;
  },
}));

const palette: Palette = {
  income: '#0a0',
  expense: '#a00',
  accent: '#00a',
  warn: '#fa0',
  text: '#000',
  textMuted: '#666',
  line: '#ccc',
  series: ['#1', '#2', '#3', '#4', '#5', '#6'],
  liquid: '#l',
  cash: '#k',
  surface: '#s',
  depot: '#d',
  dividend: '#v',
  compare: '#c',
  fixed: '#f',
};

// Farbe je Kategorie-ID (wie der Aufrufer sie aus categoryColorVar und palette.series baut).
const colorOf = (categoryId: number | null) => (categoryId === 3 ? palette.series[1]! : palette.series[0]!);

const ledger = { categories: vi.fn(async (): Promise<CategoryNode[]> => []) } as unknown as LedgerApi;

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
    const { nodes, links } = sankeyData(flow, new Set(), labels, palette, colorOf);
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
    const { nodes, links } = sankeyData(flow, new Set(['cat:7', 'saved']), labels, palette, colorOf);
    const names = nodes.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    for (const link of links) {
      expect(link.value).toBeGreaterThan(0);
      expect(names).toContain(link.source);
      expect(names).toContain(link.target);
    }
  });

  test.each(flows)('%s: reserves node only when reservesCents > 0, invested/kept only when > 0', (_, flow) => {
    const { nodes } = sankeyData(flow, new Set(['saved']), labels, palette, colorOf);
    const names = nodes.map((n) => n.name);
    expect(names.includes('reserves')).toBe(flow.reservesCents > 0);
    expect(names.includes('invested')).toBe(flow.investedCents > 0);
    expect(names.includes('kept')).toBe(flow.keptCents > 0);
  });

  test('collapsed groups have no child nodes', () => {
    const { nodes } = sankeyData(normal, new Set(), labels, palette, colorOf);
    expect(nodes.map((n) => n.name)).toEqual(['income', 'cat:7', 'cat:3', 'saved']);
  });

  test('income fills targets in order, reserves cover the rest', () => {
    const { links } = sankeyData(deficit, new Set(), labels, palette, colorOf);
    expect(linkBetween(links, 'income', 'cat:7')?.value).toBe(100000);
    expect(linkBetween(links, 'reserves', 'cat:7')?.value).toBe(30000);
  });

  test('expanded group links to its children with the group sum', () => {
    const { nodes, links } = sankeyData(normal, new Set(['cat:7']), labels, palette, colorOf);
    expect(linkBetween(links, 'cat:7', 'cat:7:70')?.value).toBe(70000);
    expect(linkBetween(links, 'cat:7', 'cat:7:7')?.value).toBe(42000);
    expect(outOf(links, 'cat:7')).toBe(112000);
    // Quelle → Gruppe bleibt erhalten
    expect(intoNode(links, 'cat:7')).toBe(112000);
    expect(nodes.map((n) => n.name)).toContain('cat:7:7');
  });

  test('expanded saved target links to invested and kept', () => {
    const { links } = sankeyData(normal, new Set(['saved']), labels, palette, colorOf);
    expect(linkBetween(links, 'saved', 'invested')?.value).toBe(22000);
    expect(linkBetween(links, 'saved', 'kept')?.value).toBe(213000);
    expect(outOf(links, 'saved')).toBe(235000);
    expect(intoNode(links, 'saved')).toBe(235000);
  });

  test('uncategorized group has id cat:none and the uncategorized label', () => {
    const { nodes } = sankeyData(refund, new Set(), labels, palette, colorOf);
    const node = nodes.find((n) => n.name === 'cat:none');
    expect(node?.label).toContain(labels.uncategorized);
  });

  test('a group takes the colour of its category, not of its position', () => {
    const byId = (categoryId: number | null) => (categoryId === 5 ? '#c5' : '#other');
    const one: CashFlow = { ...normal, incomeCents: 40000, groups: [{ categoryId: 5, name: 'Y', cents: 40000, children: [] }] };
    const { nodes } = sankeyData(one, new Set(), labels, palette, byId);
    expect(nodes.find((n) => n.name === 'cat:5')?.itemStyle?.color).toBe('#c5');
  });

  test('uncategorized group uses the muted text colour and income/reserves/saved use their tokens', () => {
    const { nodes } = sankeyData(refund, new Set(), labels, palette, colorOf);
    const color = (name: string) => nodes.find((n) => n.name === name)?.itemStyle?.color;
    expect(color('cat:none')).toBe(palette.textMuted);
    const { nodes: normalNodes } = sankeyData(normal, new Set(), labels, palette, colorOf);
    const normalColor = (name: string) => normalNodes.find((n) => n.name === name)?.itemStyle?.color;
    expect(normalColor('income')).toBe(palette.income);
    expect(normalColor('cat:7')).toBe(palette.series[0]);
    expect(normalColor('cat:3')).toBe(palette.series[1]);
    expect(normalColor('saved')).toBe(palette.accent);
  });
});

describe('sankeyOption', () => {
  test('uses adjacency focus for emphasis', () => {
    const data = sankeyData(normal, new Set(), labels, palette, colorOf);
    const option = sankeyOption(data, palette) as EChartsCoreOption & {
      series: { emphasis?: { focus?: string } }[];
    };
    expect(option.series[0]?.emphasis?.focus).toBe('adjacency');
    // Ziehen würde den Klick zum Aufklappen verschlucken.
    expect((option.series[0] as { draggable?: boolean }).draggable).toBe(false);
  });

  test('passes nodes and links through', () => {
    const data = sankeyData(deficit, new Set(), labels, palette, colorOf);
    const option = sankeyOption(data, palette) as EChartsCoreOption & {
      series: { data: SankeyNode[]; links: SankeyLink[] }[];
    };
    expect(option.series[0]?.data.map((n) => n.name)).toEqual(data.nodes.map((n) => n.name));
    expect(option.series[0]?.links).toEqual(data.links);
  });

  test('edge tooltip names both ends without amounts and shows the link value', () => {
    const data = sankeyData(deficit, new Set(), labels, palette, colorOf);
    const option = sankeyOption(data, palette) as unknown as { tooltip: { formatter: (p: unknown) => string } };
    const text = option.tooltip.formatter({ dataType: 'edge', name: 'income > cat:7', value: 100000 });
    expect(text).toBe(`Einnahmen → Wohnen: ${formatEuro(100000)}`);
  });

  test('node tooltip shows the label with its amount', () => {
    const data = sankeyData(deficit, new Set(), labels, palette, colorOf);
    const option = sankeyOption(data, palette) as unknown as { tooltip: { formatter: (p: unknown) => string } };
    expect(option.tooltip.formatter({ dataType: 'node', name: 'cat:7' })).toBe(`Wohnen: ${formatEuro(130000)}`);
  });

  test('right column labels get a right margin, a width and are truncated', () => {
    const data = sankeyData(normal, new Set(), labels, palette, colorOf);
    const option = sankeyOption(data, palette) as unknown as {
      series: { right: number; label: { overflow: string; width: number } }[];
    };
    expect(option.series[0]!.right).toBe(180);
    expect(option.series[0]!.label.overflow).toBe('truncate');
    expect(option.series[0]!.label.width).toBe(170);
  });
});

// --- Seite -----------------------------------------------------------------

function flowApi(flow: CashFlow = normal, over: Partial<ReportsApi> = {}): ReportsApi {
  return {
    overview: vi.fn(),
    trend: vi.fn(),
    flow: vi.fn(async () => flow),
    ...over,
  } as unknown as ReportsApi;
}

const linksOf = () => (chartProps.last!.option as { series: { links: SankeyLink[] }[] }).series[0]!.links;

test('the default period is the month of the shell', async () => {
  const api = flowApi();
  render(<FlowScreen api={api} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });
  expect(api.flow).toHaveBeenCalledWith({ from: '2026-06', to: '2026-06' });
});

test('quarter and year reload the period', async () => {
  const user = userEvent.setup();
  const api = flowApi();
  render(<FlowScreen api={api} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });
  await user.click(screen.getByRole('button', { name: t('flow.unit.quarter') }));
  expect(api.flow).toHaveBeenLastCalledWith({ from: '2026-04', to: '2026-06' });
  await user.click(screen.getByRole('button', { name: t('flow.unit.year') }));
  expect(api.flow).toHaveBeenLastCalledWith({ from: '2026-01', to: '2026-12' });
});

test('a click on a group expands its subcategories and a second click collapses them without a reload', async () => {
  const api = flowApi();
  render(<FlowScreen api={api} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });
  expect(linkBetween(linksOf(), 'cat:7', 'cat:7:70')).toBeUndefined();

  act(() => chartProps.last!.onClick!({ name: 'cat:7', dataIndex: 0 }));
  expect(linkBetween(linksOf(), 'cat:7', 'cat:7:70')?.value).toBe(70000);

  act(() => chartProps.last!.onClick!({ name: 'cat:7', dataIndex: 0 }));
  expect(linkBetween(linksOf(), 'cat:7', 'cat:7:70')).toBeUndefined();
  expect(api.flow).toHaveBeenCalledTimes(1);
});

test('a click on the ribbon of a group toggles it, from either side', async () => {
  render(<FlowScreen api={flowApi()} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });

  act(() => chartProps.last!.onClick!({ name: 'income > cat:7', dataIndex: 0 }));
  expect(linkBetween(linksOf(), 'cat:7', 'cat:7:70')?.value).toBe(70000);

  act(() => chartProps.last!.onClick!({ name: 'cat:7 > cat:7:70', dataIndex: 0 }));
  expect(linkBetween(linksOf(), 'cat:7', 'cat:7:70')).toBeUndefined();
});

test('a target expands and collapses by keyboard and lists its children as text', async () => {
  const user = userEvent.setup();
  render(<FlowScreen api={flowApi()} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });
  const button = screen.getByRole('button', { name: 'Wohnen' });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByText('Miete').closest('[aria-hidden]')?.getAttribute('aria-hidden')).toBe('true');

  button.focus();
  await user.keyboard('{Enter}');
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Miete').closest('[aria-hidden]')?.getAttribute('aria-hidden')).toBe('false');
  expect(screen.getByText(formatEuro(70000))).toBeTruthy();
  expect(linkBetween(linksOf(), 'cat:7', 'cat:7:70')?.value).toBe(70000);

  await user.keyboard('{Enter}');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByText('Miete').closest('[aria-hidden]')?.getAttribute('aria-hidden')).toBe('true');
  expect(linkBetween(linksOf(), 'cat:7', 'cat:7:70')).toBeUndefined();
});

test('gespart expands by keyboard into invested and kept', async () => {
  const user = userEvent.setup();
  render(<FlowScreen api={flowApi()} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });
  const button = screen.getByRole('button', { name: t('flow.saved') });
  button.focus();
  await user.keyboard('{Enter}');
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText(t('flow.invested'))).toBeTruthy();
  expect(screen.getByText(formatEuro(213000))).toBeTruthy();
});

test('targets without children are plain text, not buttons', async () => {
  render(<FlowScreen api={flowApi()} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });
  expect(screen.queryByRole('button', { name: 'Mobilität' })).toBeNull();
  expect(screen.getByText('Mobilität')).toBeTruthy();
});

test('the page lists income, reserves, expenses and savings as numbers', async () => {
  render(<FlowScreen api={flowApi(deficit)} ledger={ledger} month="2026-06" />);
  await screen.findByRole('img', { name: t('flow.chart') });
  expect(screen.getByText(formatEuro(100000))).toBeTruthy();
  expect(screen.getByText(formatEuro(30000))).toBeTruthy();
  expect(screen.getAllByText(formatEuro(130000)).length).toBeGreaterThan(0);
  expect(screen.getByText(t('flow.saved'))).toBeTruthy();
});

test('without income and expenses the page shows the empty state', async () => {
  const none: CashFlow = { incomeCents: 0, reservesCents: 0, groups: [], investedCents: 0, keptCents: 0 };
  render(<FlowScreen api={flowApi(none)} ledger={ledger} month="2026-06" />);
  expect(await screen.findByText(t('reports.empty'))).toBeTruthy();
  expect(screen.queryByRole('img', { name: t('flow.chart') })).toBeNull();
});

test('a deficit shows the reserves hint', async () => {
  render(<FlowScreen api={flowApi(deficit)} ledger={ledger} month="2026-06" />);
  expect(await screen.findByText(t('flow.reserveHint'))).toBeTruthy();
});

test('a load error is shown and the period selection stays visible', async () => {
  const api = flowApi(normal, { flow: vi.fn(async () => { throw new Error('boom'); }) } as Partial<ReportsApi>);
  render(<FlowScreen api={api} ledger={ledger} month="2026-06" />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('group', { name: t('flow.unit.label') })).toBeTruthy();
});
