import type { Worksheet } from 'exceljs';
import { parseAmountInput } from '../money';
import { LABELS } from '../export/labels';
import type { ExportLabels } from '../export/labels';
import type { ParsedPosition, SheetIssue } from './types';

// Marken des Depot-Blocks (ohne Groß/Klein, Leerzeichen und Doppelpunkt, beide Sprachen).
const norm = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/:$/, '').trim().toLowerCase();
const marks = (pick: (labels: ExportLabels) => string): string[] => [LABELS.de, LABELS.en].map((l) => norm(pick(l)));
const START = marks((l) => l.portfolio);
// Ende des Blocks: Bilanzzeile oder Überschrift „Sachwerte / Abschreibung“.
const END = [...marks((l) => l.resultPercent), ...marks((l) => l.assets)];
const HEAD = {
  name: marks((l) => l.text),
  quantity: marks((l) => l.positionQuantity),
  price: marks((l) => l.positionPrice),
  previous: marks((l) => l.positionPrevious),
  code: marks((l) => l.positionCode),
  total: marks((l) => l.positionTotal),
};
// Zeile „Kaufwert“ unter der Kopfzeile: keine Position.
const PURCHASE = marks((l) => l.purchaseValue);

const keyOf = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** Schlüssel einer Position: gleicher Name und gleiche Kennung gelten als Dublette. */
export function positionKey(name: string, code: string | null): string {
  return keyOf(name) + '|' + keyOf(code ?? '');
}

// `cell.text` wirft bei verbundenen Zellen, deren erste Zelle leer ist.
const cellText = (cell: { value: unknown; readonly text: string }): string => (cell.value === null || cell.value === undefined ? '' : cell.text);

function textAt(ws: Worksheet, row: number, col: number): string {
  return cellText(ws.getCell(row, col));
}

/** Erste Zeile von `from` bis `to`, in der eine Zelle eine der Marken trägt. */
function rowWith(ws: Worksheet, from: number, to: number, set: string[]): number | null {
  // ExcelJS berechnet `columnCount` bei jedem Zugriff neu, deshalb einmal lesen.
  const cols = ws.columnCount;
  for (let r = from; r <= to; r++) {
    for (let c = 1; c <= cols; c++) {
      if (set.includes(norm(textAt(ws, r, c)))) return r;
    }
  }
  return null;
}

function isFormula(raw: unknown): boolean {
  return typeof raw === 'object' && raw !== null && ('formula' in raw || 'sharedFormula' in raw);
}

// Dezimalzahl aus Text: ganze Cent über `parseAmountInput`, sonst Dezimalzahl mit Komma oder Punkt.
function decimalOf(text: string): number | null {
  try {
    return parseAmountInput(text).cents / 100;
  } catch {
    // kein Cent-Betrag, es folgt die Dezimalzahl
  }
  const t = text.replace(/\s/g, '').replace(',', '.');
  return /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

interface NumberCell { value: number | null; invalid: boolean }

/** Gerundeter Kurs: nur ein positiver Wert zählt, sonst null. */
const positiveOrNull = (micro: number): number | null => (micro > 0 ? micro : null);

/**
 * Zahl einer Zelle: Zahl, Formel mit gespeichertem Ergebnis (auch 0 über `cell.result`) oder Text.
 * Formeln ohne Zahlenergebnis sind leer und melden nichts. Unlesbarer Text ist `invalid`.
 */
function readNumber(ws: Worksheet, row: number, col: number): NumberCell {
  const cell = ws.getCell(row, col);
  const raw: unknown = cell.value;
  if (raw === null || raw === undefined) return { value: null, invalid: false };
  if (typeof raw === 'number') return { value: raw, invalid: false };
  if (isFormula(raw)) {
    const f = raw as { result?: unknown };
    const stored = typeof f.result === 'number' ? f.result : (cell as unknown as { result?: unknown }).result;
    return { value: typeof stored === 'number' ? stored : null, invalid: false };
  }
  const text = cellText(cell).trim();
  if (text === '') return { value: null, invalid: false };
  const value = decimalOf(text);
  return value === null ? { value: null, invalid: true } : { value, invalid: false };
}

/**
 * Liest den Depot-Block „Depot / Wallet“ ab `fromRow`. null = kein lesbarer Block.
 * Ohne Marke gibt es keinen Hinweis; fehlt Bezeichnung, Stück oder Kurs in der Kopfzeile, gibt es `portfolio_header`.
 */
export function parsePortfolioBlock(ws: Worksheet, fromRow: number, issues: SheetIssue[]): ParsedPosition[] | null {
  const rows = ws.rowCount;
  const mark = rowWith(ws, fromRow, rows, START);
  if (mark === null) return null;

  // Kopfzeile: erste Zeile unter der Marke (höchstens fünf), in der „Bezeichnung“ bzw. „Description“ steht.
  const header = rowWith(ws, mark + 1, Math.min(mark + 5, rows), HEAD.name);
  const cols = ws.columnCount;
  const colOf = (set: string[], headerRow: number): number | null => {
    for (let c = 1; c <= cols; c++) {
      if (set.includes(norm(textAt(ws, headerRow, c)))) return c;
    }
    return null;
  };
  const nameCol = header === null ? null : colOf(HEAD.name, header);
  const quantityCol = header === null ? null : colOf(HEAD.quantity, header);
  const priceCol = header === null ? null : colOf(HEAD.price, header);
  if (header === null || nameCol === null || quantityCol === null || priceCol === null) {
    issues.push({ code: 'portfolio_header', sheetRow: header ?? mark, col: null });
    return null;
  }
  const previousCol = colOf(HEAD.previous, header);
  const codeCol = colOf(HEAD.code, header);
  const totalCol = colOf(HEAD.total, header);

  const end = rowWith(ws, header + 1, rows, END) ?? rows + 1;
  const list: ParsedPosition[] = [];
  const seen = new Set<string>();
  for (let r = header + 1; r < end; r++) {
    const name = textAt(ws, r, nameCol).replace(/\s+/g, ' ').trim();
    if (name === '' || PURCHASE.includes(norm(name))) continue;

    const quantity = readNumber(ws, r, quantityCol);
    if (quantity.invalid) {
      issues.push({ code: 'not_a_number', sheetRow: r, col: quantityCol });
      continue;
    }
    // Stück wird auf Hundertmillionstel gerundet; ist das Ergebnis nicht positiv, fällt die Zeile weg.
    const quantityUnits = quantity.value === null ? 0 : Math.round(quantity.value * 1e8);
    if (quantityUnits <= 0) continue;

    const code = codeCol === null ? null : textAt(ws, r, codeCol).replace(/\s+/g, ' ').trim() || null;
    const key = positionKey(name, code);
    if (seen.has(key)) {
      issues.push({ code: 'position_duplicate', sheetRow: r, col: nameCol });
      continue;
    }
    seen.add(key);

    const price = readNumber(ws, r, priceCol);
    if (price.invalid) issues.push({ code: 'not_a_number', sheetRow: r, col: priceCol });
    // Kurs auf Millionstel gerundet; ein nicht positiver Kurs gilt als fehlend.
    const micro = price.value === null ? null : positiveOrNull(Math.round(price.value * 1e6));

    let previousMicro: number | null = null;
    if (previousCol !== null) {
      const previous = readNumber(ws, r, previousCol);
      if (previous.invalid) issues.push({ code: 'not_a_number', sheetRow: r, col: previousCol });
      if (previous.value !== null) previousMicro = positiveOrNull(Math.round(previous.value * 1e6));
    }

    // Gesamtwert ist nur dann 0 (verkauft), wenn die Zelle selbst die Zahl 0 enthält, nicht eine Formel.
    const sold = totalCol !== null && ws.getCell(r, totalCol).value === 0;

    list.push({
      name,
      code,
      sheetRow: r,
      quantity: quantityUnits,
      previousMicro,
      micro,
      sold,
    });
  }
  return list;
}
