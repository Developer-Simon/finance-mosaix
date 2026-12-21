import { useRef, useState, type KeyboardEvent } from 'react';
import { formatCents } from '@mosaix/core/money';
import { errorText, t } from '../i18n';
import { formatEuro } from '../reports/format';

interface Props {
  /** Bezeichnung für Hilfstechnik, z. B. der Name des Bankkontos. */
  label: string;
  cents: number | null;
  expression: string | null;
  /** Wirft bei Ablehnung; die Zelle bleibt dann offen und zeigt den Fehler. */
  onSave(input: string): Promise<void>;
}

/** Fehlertext an der Zelle. Ein ungültiger Betrag bekommt einen eigenen Text; die übrigen Codes folgen der gemeinsamen Zuordnung. */
function cellErrorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'invalid_amount') return t('balances.error.invalid_amount');
  return errorText(err);
}

/** Klick oder Enter bearbeitet; Enter und Verlassen speichern, Escape verwirft. */
export function BalanceCell({ label, cents, expression, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const initial = useRef('');
  // Läuft gerade ein Speichern?
  const busy = useRef(false);
  // Ist die Bearbeitung beendet? Dann löst das Verlassen des Feldes nichts mehr aus.
  const done = useRef(true);

  const open = () => {
    initial.current = expression ?? (cents === null ? '' : formatCents(cents));
    setText(initial.current);
    setError(null);
    done.current = false;
    setEditing(true);
  };

  const close = () => {
    done.current = true;
    setEditing(false);
    setError(null);
  };

  const commit = async () => {
    if (busy.current || done.current) return;
    const input = text.trim();
    if (input === initial.current.trim()) {
      close();
      return;
    }
    busy.current = true;
    try {
      await onSave(input);
      close();
    } catch (err) {
      setError(cellErrorText(err));
    } finally {
      busy.current = false;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        className="balance-cell"
        aria-label={label}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            open();
          }
        }}
      >
        {cents === null ? t('balances.empty') : formatEuro(cents)}
      </button>
    );
  }

  return (
    <span className="balance-edit">
      <input
        type="text"
        autoFocus
        aria-label={label}
        aria-invalid={error !== null || undefined}
        aria-describedby={error !== null ? `${label}-error` : undefined}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => void commit()}
      />
      {error !== null && (
        <span id={`${label}-error`} className="balance-error" role="alert">{error}</span>
      )}
    </span>
  );
}
