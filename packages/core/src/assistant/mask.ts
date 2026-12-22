import { ibanIsValid } from '@mosaix/anonymize/rules';

/** Ersatz für Konto- und Kartennummern im Assistenten-Text. */
export const MASK = '•••';

// Längenbereich, in dem eine IBAN gültig sein kann.
const IBAN_MIN = 15;
const IBAN_MAX = 34;

/**
 * Sucht ab `from` eine IBAN und liefert das Ende (exklusiv) des maskierten
 * Bereichs oder -1. Zwischen zwei Zeichen ist höchstens ein Leerraum erlaubt.
 */
function ibanEnd(text: string, from: number): number {
  const ends: number[] = [];
  let compact = '';
  let i = from;
  while (i < text.length) {
    const ch = text[i] ?? '';
    if (/[A-Za-z0-9]/.test(ch)) {
      compact += ch;
      ends.push(i + 1);
      i++;
      continue;
    }
    if (/\s/.test(ch) && /[A-Za-z0-9]/.test(text[i + 1] ?? '')) {
      i++;
      continue;
    }
    break;
  }
  // Das längste gültige Präfix gewinnt.
  for (let len = Math.min(IBAN_MAX, compact.length); len >= IBAN_MIN; len--) {
    if (ibanIsValid(compact.slice(0, len))) return ends[len - 1] ?? -1;
  }
  return -1;
}

function maskIbans(text: string): string {
  // Keine Buchstaben- oder Ziffernkette davor.
  const start = /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}/g;
  let out = '';
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = start.exec(text)) !== null) {
    const end = ibanEnd(text, m.index);
    if (end < 0) continue;
    out += text.slice(pos, m.index) + MASK;
    pos = end;
    start.lastIndex = end;
  }
  return out + text.slice(pos);
}

/** Maskiert IBANs, Kartennummern mit Bindestrich und lange Ziffernfolgen. */
export function maskText(text: string): string {
  return maskIbans(text)
    .replace(/\d{4}(?:-\d{4}){2,3}(?:-?\d{1,3})?/g, MASK)
    .replace(/\d(?:\s?\d){7,}/g, MASK);
}
