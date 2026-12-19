import { useEffect, useRef } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts/core';
import { echarts } from './chartSetup';
import { captureSankey, morphSankey } from './sankeyMorph';

export interface ChartClick {
  name: string;
  dataIndex: number;
  data?: unknown;
}

export interface ChartProps {
  option: EChartsCoreOption;
  ariaLabel: string;
  height: number;
  onClick?: (p: ChartClick) => void;
  /** Ändert sich dieser Wert, gleiten die Formen vom alten zum neuen Stand. */
  morphKey?: string;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

// Der Tooltip ist ein HTML-Element: CSS-Variablen wirken direkt und folgen Hell/Dunkel.
const TOOLTIP_THEME = {
  backgroundColor: 'var(--surface)',
  borderColor: 'var(--line-strong)',
  textStyle: { color: 'var(--text)' },
};

function themed(option: EChartsCoreOption): EChartsCoreOption {
  const tooltip = option['tooltip'] as object | undefined;
  return tooltip ? { ...option, tooltip: { ...TOOLTIP_THEME, ...tooltip } } : option;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;
}

/** Themed ECharts-Diagramm als SVG. Die Zahlen stehen als Text daneben, das Diagramm ist per aria-label benannt. */
export function Chart({ option, ariaLabel, height, onClick, morphKey }: ChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  const drawnKey = useRef(morphKey);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'svg' });
    chartRef.current = chart;
    chart.on('click', (p) => {
      onClickRef.current?.({ name: String(p.name ?? ''), dataIndex: p.dataIndex, data: p.data });
    });

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => chart.resize());
    observer?.observe(el);

    return () => {
      observer?.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const base = themed(option);
    const next = prefersReducedMotion() ? { ...base, animation: false } : base;
    const before = morphKey !== drawnKey.current && !prefersReducedMotion() ? captureSankey(chart) : null;
    drawnKey.current = morphKey;
    chart.setOption(next, { notMerge: true });
    if (before) morphSankey(chart, before);
  }, [option, morphKey]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel}
      className="chart"
      style={{ height, width: '100%' }}
    />
  );
}
