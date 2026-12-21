import type { Worksheet } from 'exceljs';
import { parseAmountInput } from '../money';
import { LABELS } from '../export/labels';
import { evaluateFormula, formulaRefs, parseFormula, toGermanExpression } from './formula';
import type { ParsedBalance, SheetIssue } from './types';

// Marken des Blocks „Kontostandkontrolle:“ (ohne Groß/Klein und ohne Doppelpunkt, beide Sprachen).
const norm = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/:$/, '').trim().toLowerCase();
const START = [LABELS.de.balanceCheck, LABELS.en.balanceCheck].map(norm);
const SUM = [LABELS.de.sum, LABELS.en.sum].map(norm);
// Nächste Marke nach dem Block: ein neuer Kontostand-Block oder der Festgeld-Abschnitt.
const NEXT = [...START, LABELS.de.fixedDeposit, LABELS.en.fixedDeposit].map(norm);

function textAt(ws: Worksheet, row: number, col: number): string {
  return ws.getCell(row, col).text;
}

function isEmpty(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
}

function isNumberOrFormula(raw: unknown): boolean {
  return typeof raw === 'number' || (typeof raw === 'object' && raw !== null && 'formula' in raw);
}

interface Amount { cents: number; expression: string | null }

/**
 * Betrag einer Wertzelle. Formel ohne Verweis: Ausdruck und ausgewerteter Wert.
 * Formel mit Verweis oder nicht auswertbare Formel: gespeicherter Wert, mit Warnung.
 * Unlesbar: `not_a_number`, dann null.
 */
function readAmount(ws: Worksheet, row: number, col: number, raw: unknown, issues: SheetIssue[]): Amount | null {
  const fail = (): null => {
    issues.push({ code: 'not_a_number', sheetRow: row, col });
    return null;
  };
  if (typeof raw === 'number') return { cents: Math.round(raw * 100), expression: null };
  if (typeof raw === 'string' || (typeof raw === 'object' && raw !== null && ('richText' in raw || 'text' in raw))) {
    try {
      const { cents } = parseAmountInput(ws.getCell(row, col).text);
      issues.push({ code: 'text_number', sheetRow: row, col });
      return { cents, expression: null };
    } catch {
      return fail();
    }
  }
  if (typeof raw === 'object' && raw !== null && 'formula' in raw) {
    const f = raw as { formula?: string; result?: unknown };
    const cached = typeof f.result === 'number' ? { cents: Math.round(f.result * 100), expression: null } : null;
    const formula = f.formula ?? '';
    let refs = -1;
    try {
      refs = formulaRefs(parseFormula(formula)).length;
    } catch {
      refs = -1;
    }
    if (refs === 0) {
      try {
        const frac = evaluateFormula(parseFormula(formula), () => {
          throw new Error('keine Verweise erwartet');
        });
        return { cents: Number(frac.toCentsRounded()), expression: toGermanExpression(formula) };
      } catch {
        // fällt auf den gespeicherten Wert zurück, siehe unten
      }
    }
    if (cached === null) return fail();
    issues.push({ code: refs > 0 ? 'formula_flattened' : 'formula_cached', sheetRow: row, col });
    return cached;
  }
  return fail();
}

/** Liest den Block „Kontostandkontrolle:“ ab `fromRow`. null = kein Block. */
export function parseBalanceBlock(ws: Worksheet, fromRow: number, issues: SheetIssue[]): ParsedBalance[] | null {
  const rows = ws.rowCount;
  const cols = ws.columnCount;
  const isMarker = (r: number, c: number, set: string[]): boolean => set.includes(norm(textAt(ws, r, c)));

  // Startzeile und Namensspalte: erste Zelle mit der Marke.
  let mark = 0;
  let nameCol = 0;
  for (let r = fromRow; r <= rows && mark === 0; r++) {
    for (let c = 1; c <= cols; c++) {
      if (isMarker(r, c, START)) {
        mark = r;
        nameCol = c;
        break;
      }
    }
  }
  if (mark === 0) return null;

  // Wertspalte: letzte zusammenhängende Zelle mit der Marke. Bei nur einer Zelle wird sie unten bestimmt.
  let valueCol = nameCol;
  while (valueCol + 1 <= cols && isMarker(mark, valueCol + 1, START)) valueCol++;

  // Ende: „Summe“ oder eine nächste Marke in einer der Blockspalten.
  let end = rows + 1;
  for (let r = mark + 1; r <= rows && end > rows; r++) {
    for (let c = nameCol; c <= nameCol + 3; c++) {
      if (isMarker(r, c, [...SUM, ...NEXT])) {
        end = r;
        break;
      }
    }
  }

  if (valueCol === nameCol) {
    for (let c = nameCol + 1; c <= nameCol + 3; c++) {
      let found = false;
      for (let r = mark + 1; r < end && !found; r++) {
        found = isNumberOrFormula(ws.getCell(r, c).value);
      }
      if (found) {
        valueCol = c;
        break;
      }
    }
    if (valueCol === nameCol) valueCol = nameCol + 1;
  }

  const balances: ParsedBalance[] = [];
  const seen = new Set<string>();
  for (let r = mark + 1; r < end; r++) {
    const name = textAt(ws, r, nameCol).replace(/\s+/g, ' ').trim();
    if (name === '') continue;
    const raw: unknown = ws.getCell(r, valueCol).value;
    if (isEmpty(raw)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) {
      issues.push({ code: 'balance_duplicate', sheetRow: r, col: nameCol });
      continue;
    }
    seen.add(key);
    const amount = readAmount(ws, r, valueCol, raw, issues);
    if (amount === null) continue;
    balances.push({ name, sheetRow: r, cents: amount.cents, expression: amount.expression });
  }
  return balances;
}
