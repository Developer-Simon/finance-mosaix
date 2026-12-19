import { useEffect, useRef } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts/core';
import { echarts } from './chartSetup';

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
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;
}

/** Themed ECharts-Diagramm als SVG. Die Zahlen stehen als Text daneben, das Diagramm ist per aria-label benannt. */
export function Chart({ option, ariaLabel, height, onClick }: ChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;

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
    const next = prefersReducedMotion() ? { ...option, animation: false } : option;
    chart.setOption(next, { notMerge: true });
  }, [option]);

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
