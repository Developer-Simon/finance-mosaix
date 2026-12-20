import { useEffect, useState } from 'react';

/** `false` bei `prefers-reduced-motion` und dort, wo es kein `matchMedia` gibt (Tests): dann ohne Bewegung. */
export function motionAllowed(): boolean {
  return typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Hält ein Element nach dem Schließen noch `exitMs` gemountet, damit es den Weg zurück gehen kann.
 * Bei `prefers-reduced-motion` gilt `reducedExitMs`, falls angegeben (Überblendung), sonst sofort.
 * Ohne `matchMedia` (Tests) sofort.
 */
export function usePresence(open: boolean, exitMs: number, reducedExitMs?: number): boolean {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);

  useEffect(() => {
    if (open || !present) return;
    const delay = typeof window.matchMedia !== 'function'
      ? 0
      : motionAllowed() ? exitMs : (reducedExitMs ?? 0);
    if (delay === 0) {
      setPresent(false);
      return;
    }
    const timer = setTimeout(() => setPresent(false), delay);
    return () => clearTimeout(timer);
  }, [open, present, exitMs, reducedExitMs]);

  return present;
}
