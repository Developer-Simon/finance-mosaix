import type { ECharts } from 'echarts/core';

/* ECharts baut das Sankey bei jeder Änderung neu auf. Damit Unterkategorien sichtbar aus ihrer
   Gruppe wachsen, werden die Formen hier vom sichtbaren alten zum neuen Stand bewegt. */

const MORPH = { duration: 280, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };

type Shape = Record<string, number>;

interface Element {
  shape: Shape;
  style: Record<string, unknown>;
  parent?: { x: number; y: number } | null;
  animateFrom(from: object, config: object): void;
  animateTo(to: object, config: object): void;
}

export interface Snapshot {
  shape: Shape;
  style: Record<string, unknown>;
  offset: { x: number; y: number };
  ctor: new (opts: object) => Element;
}

export type Snapshots = Map<string, Snapshot>;

const edgeKey = (source: string, target: string) => `${source}>${target}`;

/** Elemente des ersten Diagramms je Knoten-ID bzw. `quelle>ziel`. */
function elements(chart: ECharts): Map<string, Element> {
  const found = new Map<string, Element>();
  const series = (chart as unknown as { getModel(): any }).getModel()?.getSeriesByIndex(0);
  if (series?.subType !== 'sankey') return found;
  const nodes = series.getData();
  const edges = series.getData('edge');
  const graph = series.getGraph();
  graph.eachNode((node: any) => {
    const el = nodes.getItemGraphicEl(node.dataIndex);
    if (el) found.set(node.id, el);
  });
  graph.eachEdge((edge: any) => {
    const el = edges.getItemGraphicEl(edge.dataIndex);
    if (el) found.set(edgeKey(edge.node1.id, edge.node2.id), el);
  });
  return found;
}

/** Sichtbarer Stand, auch mitten in einer laufenden Bewegung. */
export function captureSankey(chart: ECharts): Snapshots {
  const snapshots: Snapshots = new Map();
  for (const [key, el] of elements(chart)) {
    snapshots.set(key, {
      shape: { ...el.shape },
      style: { ...el.style },
      offset: { x: el.parent?.x ?? 0, y: el.parent?.y ?? 0 },
      ctor: el.constructor as Snapshot['ctor'],
    });
  }
  return snapshots;
}

/** Form eines Kindes (Knoten oder Verbindung), solange es noch ganz in seiner Gruppe `parent` steckt. */
export function collapsedShape(key: string, shape: Shape, parent: Shape): Shape {
  const right = parent['x']! + parent['width']!;
  if (key.includes('>')) {
    return { ...shape, x1: right, x2: right, cpx1: right, cpx2: right, y2: shape['y1']!, cpy2: shape['y1']! };
  }
  const bottom = parent['y']! + parent['height']!;
  return { ...shape, x: parent['x']!, y: Math.min(Math.max(shape['y']!, parent['y']!), bottom) };
}

/** ID der Gruppe, aus der ein Kind kommt; `null` für alles, was kein Kind ist. */
export function parentOf(key: string): string | null {
  const [source, target] = key.split('>') as [string, string?];
  if (target !== undefined) return source === 'income' || source === 'reserves' ? null : source;
  if (key === 'invested' || key === 'kept') return 'saved';
  const parts = key.split(':');
  return parts.length === 3 ? `${parts[0]}:${parts[1]}` : null;
}

const ghosts = new WeakMap<ECharts, object[]>();

/** Bewegt das neu gezeichnete Diagramm vom Stand `before` aus; entfallene Kinder laufen zurück. */
export function morphSankey(chart: ECharts, before: Snapshots): void {
  if (before.size === 0) return;
  const zr = chart.getZr() as unknown as { add(el: object): void; remove(el: object): void };
  for (const ghost of ghosts.get(chart) ?? []) zr.remove(ghost);
  const nextGhosts: object[] = [];
  ghosts.set(chart, nextGhosts);
  const after = elements(chart);

  for (const [key, el] of after) {
    const old = before.get(key);
    if (old) {
      el.animateFrom({ shape: old.shape }, MORPH);
      continue;
    }
    const parent = parentOf(key);
    const from = parent === null ? undefined : before.get(parent);
    if (from) el.animateFrom({ shape: collapsedShape(key, el.shape, from.shape), style: { opacity: 0 } }, MORPH);
  }

  for (const [key, old] of before) {
    if (after.has(key)) continue;
    const parent = parentOf(key);
    const target = parent === null ? undefined : after.get(parent);
    if (!target) continue;
    const ghost = new old.ctor({ shape: { ...old.shape }, style: { ...old.style }, silent: true, z2: 1 });
    Object.assign(ghost, old.offset);
    zr.add(ghost);
    nextGhosts.push(ghost);
    ghost.animateTo(
      { shape: collapsedShape(key, old.shape, target.shape), style: { opacity: 0 } },
      { ...MORPH, done: () => zr.remove(ghost) },
    );
  }
}
