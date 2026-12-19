import { useEffect, type ReactNode, type RefObject } from 'react';
import { usePresence } from './motion';

const EXIT_MS = 120;

/** Schließt bei Klick außerhalb von `ref` und bei Escape. */
export function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: (byKey: boolean) => void): void {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close(true);
    };
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, ref, close]);
}

/**
 * Schwebende Fläche, die aus ihrem Auslöser wächst und denselben Weg zurück geht.
 * `instant`: per Tastatur geöffnet, dann ohne Bewegung.
 */
export function Popover({ open, instant = false, className = '', children }: {
  open: boolean;
  instant?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const present = usePresence(open, EXIT_MS);
  if (!present) return null;
  return (
    <div className={`float ${open ? '' : 'closing'} ${instant ? 'instant' : ''} ${className}`}>{children}</div>
  );
}
