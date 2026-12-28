import { useEffect, useRef, useState } from 'react';
import { motionAllowed } from './motion';

const DURATION_MS = 300;
/** Kommt ein neuer Wert früher als so viele ms nach dem letzten Wechsel, steht er sofort. */
const RAPID_MS = 300;

const easeOut = (x: number) => 1 - (1 - x) ** 3;

/**
 * Zählt beim Wechsel vom gerade sichtbaren Wert zum neuen. Ein neuer Wechsel setzt dort an,
 * wo die Zahl steht. Beim ersten Anzeigen und bei reduzierter Bewegung steht sie sofort.
 * `round` hält Cent-Beträge ganz.
 */
export function AnimatedNumber({ value, format, round = true, from, instant = false }: {
  value: number;
  format: (value: number) => string;
  round?: boolean;
  /** Startwert beim ersten Anzeigen: die Zahl zählt von dort zum Wert. */
  from?: number;
  /** Neue Werte stehen sofort, etwa unter dem Zeiger. */
  instant?: boolean;
}) {
  const [shown, setShown] = useState(from ?? value);
  const current = useRef(from ?? value);
  // Auch der Schritt aus `instant` heraus zählt nicht: der Zeiger verlässt das Diagramm.
  const wasInstant = useRef(instant);
  const still = instant || wasInstant.current;
  const lastChange = useRef<number | null>(null);

  useEffect(() => {
    const skip = instant || wasInstant.current;
    wasInstant.current = instant;
    const start = current.current;
    if (start === value) return;
    if (skip) {
      current.current = value;
      setShown(value);
      return;
    }
    const now = performance.now();
    const rapid = lastChange.current !== null && now - lastChange.current < RAPID_MS;
    lastChange.current = now;
    if (!motionAllowed() || rapid) {
      current.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    let begin: number | null = null;
    const step = (now: number) => {
      begin ??= now;
      const progress = Math.min((now - begin) / DURATION_MS, 1);
      const next = progress === 1 ? value : start + (value - start) * easeOut(progress);
      current.current = round ? Math.round(next) : next;
      setShown(current.current);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, round, instant]);

  return <>{format(motionAllowed() && !still ? shown : value)}</>;
}
