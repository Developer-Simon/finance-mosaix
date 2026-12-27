import { useEffect, useRef, useState } from 'react';
import { usePresence } from '../ui/motion';

/** Seitenblatt: 320 ms rein, 260 ms raus; bei reduzierter Bewegung nur eine Überblendung. */
export const SHEET_EXIT_MS = 260;
export const SHEET_REDUCED_EXIT_MS = 180;

/**
 * Gemeinsame Mechanik der Seitenblätter: Der Inhalt bleibt beim Schließen stehen, bis die Ausblend-Zeit um ist.
 * Beim Öffnen geht der Fokus auf „Schließen“; der Auslöser merkt sich den Fokus davor.
 * Escape schließt das Blatt, außer ein Dialog ist offen oder ein Feld hat das Ereignis schon genutzt.
 */
export function useSheet(selected: number | null, onClose: () => void) {
  const open = selected !== null;
  const present = usePresence(open, SHEET_EXIT_MS, SHEET_REDUCED_EXIT_MS);
  const [kept, setKept] = useState<number | null>(selected);
  if (selected !== null && selected !== kept) setKept(selected);
  const id = selected ?? (present ? kept : null);

  const asideRef = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    trigger.current = document.activeElement as HTMLElement | null;
    // Das Blatt liegt beim Öffnen noch außerhalb (translateX); ohne preventScroll scrollt der Browser den Vorfahren nach links.
    asideRef.current?.querySelector<HTMLElement>('.dep-sheet-close')?.focus({ preventScroll: true });
  }, [open]);

  const dismiss = () => {
    onClose();
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.modal-scrim') !== null) return;
      dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // `dismiss` hängt nur von `onClose` und dem Auslöser ab; der Auslöser liegt in einer Referenz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onClose]);

  return { id, open, asideRef, dismiss };
}
