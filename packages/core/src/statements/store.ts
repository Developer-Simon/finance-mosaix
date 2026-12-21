import { createHash } from 'node:crypto';
import type { StatementLine } from './types';

// Fingerprint einer Auszugsbuchung: Datum, Betrag in Cent und Rohtext (Großschreibung, einfache Leerzeichen).
export function fingerprintOf(line: Pick<StatementLine, 'bookingDate' | 'cents' | 'rawText'>): string {
  const text = line.rawText.trim().replace(/\s+/g, ' ').toUpperCase();
  return createHash('sha256').update(`${line.bookingDate}|${line.cents}|${text}`).digest('hex');
}
