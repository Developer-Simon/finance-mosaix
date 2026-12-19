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
export function AnimatedNumber({ value, format, round = true }: {
  value: number;
  format: (value: number) => string;
  round?: boolean;
}) {
  const [shown, setShown] = useState(value);
  const current = useRef(value);
  const lastChange = useRef<number | null>(null);

  useEffect(() => {
    const from = current.current;
    if (from === value) return;
    const now = performance.now();
    const rapid = lastChange.current !== null && now - lastChange.current < RAPID_MS;
    lastChange.current = now;
    if (!motionAllowed() || rapid) {
      current.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const progress = Math.min((now - start) / DURATION_MS, 1);
      const next = progress === 1 ? value : from + (value - from) * easeOut(progress);
      current.current = round ? Math.round(next) : next;
      setShown(current.current);
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, round]);

  return <>{format(motionAllowed() ? shown : value)}</>;
}
