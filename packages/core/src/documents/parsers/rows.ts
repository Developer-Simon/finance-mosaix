import type { Line, TextItem } from '@mosaix/anonymize/types';
import { textOf } from '../../statements/parsers/text.ts';

// Zeilen und Spalten eines Belegs, gemeinsam für alle Broker.

// Zeile mit Text und Items (wie Line), Index in lines für Fehlerorte.
export interface Row extends Line { index: number }

// Spalte in x-Punkten: von (einschließlich) bis (ausschließlich).
export type Span = readonly [number, number];

// Gedruckte Seitenzahl: "SEITE 1 von 2", "Seite 1 / 2" oder "Seite 1/2".
const PAGE_OF = /\bseite \d+ ?(?:von|\/) ?(\d+)$/i;

// Alle Zeilen mit nach x sortierten Items; jede Zeile behält ihren Index in lines.
export function rowsOf(lines: Line[]): Row[] {
  return lines.map((l, index) => ({ ...l, text: textOf(l.items), items: [...l.items].sort((a, b) => a.x - b.x), index }));
}

// Text einer Spalte der Zeile.
export function cell(row: Row, [from, to]: Span): string {
  const items: TextItem[] = row.items.filter((it) => it.x >= from && it.x < to);
  return textOf(items);
}

// true, wenn alle gedruckten Seiten vorliegen; ohne Seitenzahl gilt der Beleg als unvollständig.
export function pagesComplete(rows: Row[]): boolean {
  const totals = rows.flatMap((r) => PAGE_OF.exec(r.text)?.[1] ?? []).map(Number);
  return totals.length > 0 && new Set(rows.map((r) => r.page)).size >= Math.max(...totals);
}
