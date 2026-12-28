import type { Worksheet } from 'exceljs';
import { parseAmountInput } from '../money';
import { LABELS } from '../export/labels';
import { evaluateFormula, formulaRefs, parseFormula, toGermanExpression } from './formula';
import type { ParsedBalance, SheetIssue } from './types';

// Marken des Blocks „Kontostandkontrolle:“ (ohne Groß/Klein und ohne Doppelpunkt, beide Sprachen).
const norm = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(/:$/, '').trim().toLowerCase();
const START = [LABELS.de.balanceCheck, LABELS.en.balanceCheck].map(norm);
const SUM = [LABELS.de.sum, LABELS.en.sum].map(norm);
// Marke des Festgeld-Blocks „Festgeld:“ (beide Sprachen).
const FIXED = [LABELS.de.fixedDeposit, LABELS.en.fixedDeposit].map(norm);
// Frühere Überschrift desselben Blocks. Sie zählt nur mit Doppelpunkt, weil „Sparen“ auch ein Kontoname ist.
const FIXED_FORMER = 'sparen:';
const markerKey = (text: string): string => (text.trim().toLowerCase() === FIXED_FORMER ? FIXED[0]! : norm(text));
// Nächste Marke nach dem Kontostand-Block: ein neuer Kontostand-Block oder der Festgeld-Abschnitt.
const NEXT = [...START, ...FIXED];
// Kopfzeile unter der Marke des Festgeld-Blocks: Name links, Stand rechts (beide Sprachen).
const DEPOSIT_NAME = [LABELS.de.depositName, LABELS.en.depositName].map(norm);
const BALANCE = [LABELS.de.balance, LABELS.en.balance].map(norm);

function textAt(ws: Worksheet, row: number, col: number): string {
  const cell = ws.getCell(row, col);
  // `cell.text` wirft bei verbundenen Zellen, deren erste Zelle leer ist.
  return cell.value === null || cell.value === undefined ? '' : cell.text;
}

function isEmpty(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
}

// Heruntergezogene Formeln liegen ab der zweiten Zelle als `sharedFormula` vor.
function isFormula(raw: unknown): boolean {
  return typeof raw === 'object' && raw !== null && ('formula' in raw || 'sharedFormula' in raw);
}

function isNumberOrFormula(raw: unknown): boolean {
  return typeof raw === 'number' || isFormula(raw);
}

interface Amount { cents: number; expression: string | null }

/**
 * Betrag einer Wertzelle. Formel ohne Verweis: Ausdruck und ausgewerteter Wert.
 * Formel mit Verweis oder nicht auswertbare Formel: gespeicherter Wert, mit Warnung.
 * Mit Kopfzeile (Festgeld-Tabelle der App) meldet eine Formel mit Verweisen keinen Hinweis.
 * Unlesbar: `not_a_number`, dann null.
 */
function readAmount(
  ws: Worksheet,
  row: number,
  col: number,
  raw: unknown,
  issues: SheetIssue[],
  withHeader = false,
): Amount | null {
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
  if (isFormula(raw)) {
    const f = raw as { result?: unknown };
    // ExcelJS liefert ein gespeichertes Ergebnis 0 nur am Zellobjekt (`cell.result`), nicht in `value.result`.
    const stored = typeof f.result === 'number' ? f.result : (ws.getCell(row, col) as unknown as { result?: unknown }).result;
    const cached = typeof stored === 'number' ? { cents: Math.round(stored * 100), expression: null } : null;
    // `cell.formula` liefert bei geteilten Formeln die auf die Zelle verschobene Formel.
    const formula = ws.getCell(row, col).formula ?? '';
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
    if (withHeader && refs > 0) return cached;
    issues.push({ code: refs > 0 ? 'formula_flattened' : 'formula_cached', sheetRow: row, col });
    return cached;
  }
  return fail();
}

/** Liest den Block „Kontostandkontrolle:“ ab `fromRow`. null = kein Block. */
export function parseBalanceBlock(ws: Worksheet, fromRow: number, issues: SheetIssue[]): ParsedBalance[] | null {
  return parseBlock(ws, fromRow, issues, START, NEXT);
}

/** Liest den Block „Festgeld:“ ab `fromRow`. null = kein Block. */
export function parseDepositBlock(ws: Worksheet, fromRow: number, issues: SheetIssue[]): ParsedBalance[] | null {
  return parseBlock(ws, fromRow, issues, FIXED, [...START, ...FIXED]);
}

/** Gemeinsamer Leser für Blöcke mit Name und Wert. `start` = Marken des Blocks, `next` = Marken danach. */
function parseBlock(
  ws: Worksheet,
  fromRow: number,
  issues: SheetIssue[],
  start: string[],
  next: string[],
): ParsedBalance[] | null {
  const rows = ws.rowCount;
  const cols = ws.columnCount;
  const isMarker = (r: number, c: number, set: string[]): boolean => set.includes(markerKey(textAt(ws, r, c)));
  // Eine Marke des Blocks steht allein in ihrer Zeile: rechts daneben (bis drei Spalten) darf keine Zahl und keine Formel stehen.
  // So ist ein Bankkonto oder Festgeld namens „Festgeld“ mit Betrag keine Blockmarke.
  const hasValueRight = (r: number, c: number): boolean => {
    for (let cc = c + 1; cc <= Math.min(c + 3, cols); cc++) {
      if (isNumberOrFormula(ws.getCell(r, cc).value)) return true;
    }
    return false;
  };
  const isBoundary = (r: number, c: number, set: string[]): boolean => isMarker(r, c, set) && !hasValueRight(r, c);

  // Startzeile und Namensspalte: erste Zelle mit der Marke.
  let mark = 0;
  let nameCol = 0;
  for (let r = fromRow; r <= rows && mark === 0; r++) {
    for (let c = 1; c <= cols; c++) {
      if (isBoundary(r, c, start)) {
        mark = r;
        nameCol = c;
        break;
      }
    }
  }
  if (mark === 0) return null;

  // Wertspalte: letzte zusammenhängende Zelle mit der Marke. Bei nur einer Zelle wird sie unten bestimmt.
  let valueCol = nameCol;
  while (valueCol + 1 <= cols && isMarker(mark, valueCol + 1, start)) valueCol++;

  // Kopfzeile direkt unter der Marke: „Name“ in der Namensspalte, „Stand“ rechts davon.
  // Dann ist die Stand-Spalte die Wertspalte, die Kopfzeile wird übersprungen.
  let withHeader = false;
  if (isMarker(mark + 1, nameCol, DEPOSIT_NAME)) {
    for (let c = nameCol + 1; c <= cols && !withHeader; c++) {
      if (isMarker(mark + 1, c, BALANCE)) {
        valueCol = c;
        withHeader = true;
      }
    }
  }
  const first = withHeader ? mark + 2 : mark + 1;

  // Ende: „Summe“ oder eine nächste Marke in einer der Blockspalten.
  let end = rows + 1;
  for (let r = mark + 1; r <= rows && end > rows; r++) {
    for (let c = nameCol; c <= Math.max(nameCol + 3, valueCol); c++) {
      if (isMarker(r, c, SUM) || isBoundary(r, c, next)) {
        end = r;
        break;
      }
    }
  }

  if (!withHeader && valueCol === nameCol) {
    for (let c = nameCol + 1; c <= nameCol + 3; c++) {
      let found = false;
      for (let r = first; r < end && !found; r++) {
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
  for (let r = first; r < end; r++) {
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
    const amount = readAmount(ws, r, valueCol, raw, issues, withHeader);
    if (amount === null) continue;
    balances.push({ name, sheetRow: r, cents: amount.cents, expression: amount.expression });
  }
  return balances;
}
