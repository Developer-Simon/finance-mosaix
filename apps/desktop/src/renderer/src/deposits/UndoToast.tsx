import { useEffect, useRef } from 'react';
import { t, useLocale } from '../i18n';

/** Wie lange die Meldung stehen bleibt, bevor sie von selbst verschwindet. */
const SHOW_MS = 6000;

export interface UndoToastProps {
  toast: { id: number; text: string } | null;
  onUndo(): void;
  onDismiss(): void;
}

/**
 * Meldung unten in der Mitte mit „Rückgängig“. Der Bereich bleibt dauerhaft stehen (role="status"),
 * damit Hilfstechnik neue Meldungen ankündigt. Verschwindet nach 6 s; die Seite räumt sie bei jeder Änderung weg.
 */
export function UndoToast({ toast, onUndo, onDismiss }: UndoToastProps) {
  useLocale();
  // Der Zeitgeber hängt an der Meldung, nicht am Rückruf; so setzt ein neuer Rückruf den Zeitgeber nicht zurück.
  const dismiss = useRef(onDismiss);
  useEffect(() => {
    dismiss.current = onDismiss;
  });

  const id = toast?.id;
  useEffect(() => {
    if (id === undefined) return;
    const timer = setTimeout(() => dismiss.current(), SHOW_MS);
    return () => clearTimeout(timer);
  }, [id]);

  return (
    <div className="dep-toast-slot" role="status">
      {toast !== null && (
        <div key={toast.id} className="dep-toast">
          <span>{toast.text}</span>
          <button type="button" onClick={onUndo}>{t('ledger.undo')}</button>
        </div>
      )}
    </div>
  );
}
