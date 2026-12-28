import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { parseDecimalInput } from '@mosaix/core/money';
import { t } from '../i18n';

/** Kurse liegen in Millionstel Euro vor, also sechs Nachkommastellen. */
const PRICE_DIGITS = 6;

export interface PriceFieldProps {
  initial: string;
  placeholder: string;
  label: string;
  onCommit(input: string, move: 1 | -1 | 0): void;
  onCancel(): void;
}

/** Leer ist gültig (Kurs entfernen oder keiner), sonst muss der Ausdruck lesbar und größer als 0 sein. */
export function isValidPrice(input: string): boolean {
  if (input.trim() === '') return true;
  try {
    return parseDecimalInput(input, PRICE_DIGITS).value > 0;
  } catch {
    return false;
  }
}

/**
 * Eingabe, die gespeichert werden soll, oder `null` wenn nichts zu speichern ist: unverändert,
 * oder leer bei fehlendem Kurs. Der Aufrufer speichert nur bei einem Wert ungleich `null`.
 */
export function changedPrice(initial: string, input: string): string | null {
  return input.trim() === initial.trim() ? null : input;
}

/**
 * Kursfeld einer Zeile. Enter und Tab bestätigen mit Bewegung (1, Umschalt+Tab mit -1), Escape verwirft,
 * Klick woandershin speichert Gültiges und verwirft Ungültiges.
 */
export function PriceField({ initial, placeholder, label, onCommit, onCancel }: PriceFieldProps) {
  const [text, setText] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const finished = useRef(false);
  const errorId = useId();

  function commit(move: 1 | -1 | 0): void {
    finished.current = true;
    onCommit(text, move);
  }

  function confirm(move: 1 | -1): void {
    if (!isValidPrice(text)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    commit(move);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirm(1);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      confirm(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finished.current = true;
      onCancel();
    }
  }

  function onBlur(): void {
    if (finished.current) return;
    if (!isValidPrice(text)) {
      finished.current = true;
      onCancel();
      return;
    }
    commit(0);
  }

  return (
    <>
      <input
        className="num"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
      {invalid && (
        <span id={errorId} className="portfolio-price-error">
          {t('portfolio.price.invalid')}
        </span>
      )}
    </>
  );
}
