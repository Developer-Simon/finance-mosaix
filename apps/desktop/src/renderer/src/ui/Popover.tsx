import { forwardRef, useEffect, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { usePresence } from './motion';

export const EXIT_MS = 120;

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
 * `open=false` blendet aus, danach ist sie nicht mehr gemountet. `origin` ist der Klickpunkt des Wachsens.
 * `instant`: per Tastatur geöffnet, dann ohne Bewegung.
 */
export const Popover = forwardRef<HTMLDivElement, {
  open: boolean;
  instant?: boolean;
  className?: string;
  style?: CSSProperties;
  origin?: string;
  role?: string;
  label?: string;
  children: ReactNode;
}>(function Popover({ open, instant = false, className = '', style, origin = 'top left', role, label, children }, ref) {
  const present = usePresence(open, EXIT_MS);
  if (!present) return null;
  return (
    <div
      ref={ref}
      role={role}
      aria-label={label}
      className={`float ${open ? '' : 'closing'} ${instant ? 'instant' : ''} ${className}`}
      style={{ transformOrigin: origin, ...style }}
    >
      {children}
    </div>
  );
});
