import { useEffect, useRef, type ReactNode } from 'react';
import { usePresence } from './motion';

export const EXIT_MS = 200;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modaler Dialog mit weichem Hintergrund. Schließt bei Escape und bei Klick auf den Hintergrund,
 * hält den Fokus im Dialog und gibt ihn beim Schließen an den vorherigen Auslöser zurück.
 */
export function Modal({ open, onClose, label, className = '', children }: {
  open: boolean;
  onClose(): void;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const present = usePresence(open, EXIT_MS);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement as HTMLElement | null;
    const card = cardRef.current;
    const first = card?.querySelector<HTMLElement>('[autofocus]') ?? card?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => trigger?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!e.defaultPrevented) onClose();
        return;
      }
      if (e.key !== 'Tab' || !cardRef.current) return;
      const items = cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const inside = cardRef.current.contains(document.activeElement);
      if (e.shiftKey) {
        if (!inside || document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (!inside || document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!present) return null;
  return (
    <div
      className={`modal-scrim ${open ? '' : 'closing'}`}
      onPointerDown={(e) => {
        if (open && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`modal-card ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
