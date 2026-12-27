import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Setzt die Scrollfläche des Inhalts beim Schrittwechsel nach oben, ohne Bewegung und vor dem Zeichnen. */
export function useScrollTop<T extends HTMLElement>(step: string): RefObject<T | null> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const area = ref.current?.closest('.content');
    if (area) area.scrollTop = 0;
  }, [step]);
  return ref;
}
