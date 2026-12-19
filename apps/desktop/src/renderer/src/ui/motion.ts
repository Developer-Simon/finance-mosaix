import { useEffect, useState } from 'react';

/** `false` bei `prefers-reduced-motion` und dort, wo es kein `matchMedia` gibt (Tests): dann ohne Bewegung. */
export function motionAllowed(): boolean {
  return typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Hält ein Element nach dem Schließen noch `exitMs` gemountet, damit es den Weg zurück gehen kann. */
export function usePresence(open: boolean, exitMs: number): boolean {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);

  useEffect(() => {
    if (open || !present) return;
    if (!motionAllowed()) {
      setPresent(false);
      return;
    }
    const timer = setTimeout(() => setPresent(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, present, exitMs]);

  return present;
}
