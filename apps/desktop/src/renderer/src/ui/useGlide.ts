import { useLayoutEffect, useRef } from 'react';
import { motionAllowed } from './motion';

const TIMING = { duration: 420, easing: 'cubic-bezier(.32, .72, 0, 1)' };

/**
 * Wechselt die Reihenfolge von `[data-card]`-Kindern, gleitet jedes von seinem alten an seinen neuen Platz (FLIP),
 * neue blenden ein. Nur `transform` und `opacity`, ohne Überschwingen; bei reduzierter Bewegung springt die Liste.
 */
export function useGlide<T extends HTMLElement>(order: string) {
  const list = useRef<T>(null);
  const last = useRef({ order, tops: new Map<string, number>() });
  useLayoutEffect(() => {
    const items = Array.from(list.current?.querySelectorAll<HTMLElement>(':scope > [data-card]') ?? []);
    const tops = new Map(items.map((item) => [item.dataset.card!, item.offsetTop]));
    const changed = last.current.order !== order && last.current.tops.size > 0;
    for (const item of items) {
      if (!changed || !motionAllowed() || typeof item.animate !== 'function') continue;
      const before = last.current.tops.get(item.dataset.card!);
      if (before === undefined) {
        item.animate([{ opacity: 0 }, { opacity: 1 }], TIMING);
        continue;
      }
      const delta = before - item.offsetTop;
      if (delta === 0) continue;
      // Was nach unten wandert, liegt oben, damit man ihm folgen kann.
      const zIndex = delta < 0 ? 2 : 1;
      item.animate([{ transform: `translateY(${delta}px)`, zIndex }, { transform: 'none', zIndex }], TIMING);
    }
    last.current = { order, tops };
  });
  return list;
}
