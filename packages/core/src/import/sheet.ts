import type { Worksheet } from 'exceljs';
import { parseAmountInput } from '../money';
import { Fraction } from '../money/fraction';
import { LABELS } from '../export/labels';
import { parseBalanceBlock, parseDepositBlock } from './balanceBlock';
import { parsePortfolioBlock } from './portfolioBlock';
import {
  colToLetter,
  evaluateFormula,
  formulaRefs,
  FormulaError,
  negatedRef,
  parseFormula,
  toGermanExpression,
} from './formula';
import type { CellAddr } from './formula';
import type {
  ImportWarningCode,
  ParsedCell,
  ParsedRow,
  ParsedSheet,
  SheetColumn,
  SheetIssue,
} from './types';

// Monatsnamen wie im Legacy-Importer (legacy/src/finance_mosaix/core/import_transactions.py).
// Umlaute werden vor dem Nachschlagen zu ae/oe/ue/ss normalisiert; "mär" steht zusätzlich
// direkt in der Tabelle, weil die Bindung „Mär 2025“ → 2025-03 verlangt.
const MONTHS: Record<string, number> = {
  januar: 1, jan: 1, january: 1,
  februar: 2, feb: 2, february: 2,
  märz: 3, maerz: 3, marz: 3, mar: 3, mär: 3, march: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  august: 8, aug: 8,
  september: 9, sep: 9,
  oktober: 10, okt: 10, october: 10,
  november: 11, nov: 11,
  dezember: 12, dez: 12, december: 12,
};

function lookupMonth(word: string): number | undefined {
  const lower = word.toLowerCase();
  const folded = lower
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
  return MONTHS[lower] ?? MONTHS[folded];
}

export function parseSheetMonth(name: string): string | null {
  const match = /([A-Za-zÄÖÜäöüß]+)[\s\-_.]+(\d{4})/.exec(name);
  if (!match) return null;
  const [, word = '', year = ''] = match;
  const month = lookupMonth(word);
  if (month === undefined) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function normalizeLabel(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  const quoted = /^["„](.*)["“]$/.exec(t);
  if (quoted) t = (quoted[1] ?? '').trim();
  return t;
}

// ---------------------------------------------------------------------------
// Blatt-Parser

const NR_HEADERS = ['nr.', 'nr', 'no.', 'no'];
const END_MARKERS = ['bilanz:', 'balance:'];
const DEPOT_MARKERS = ['depot / wallet', 'portfolio / wallet', 'sachwerte / abschreibung', 'goods / depreciation'];
const OPENING_LABELS = ['anfangskapital', 'opening balance', 'starting capital'];
// Anfangskapital, das der Export als Verweis auf die Monatsübersicht der App schreibt (abgeleitet, nicht Nutzerwert).
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DERIVED_OPENING = new RegExp(
  `^'?(${[LABELS.de.overview, LABELS.en.overview].map(escapeRegExp).join('|')})'?!`,
);

type Raw =
  | { kind: 'empty' }
  | { kind: 'number'; n: number }
  | { kind: 'text'; s: string }
  | { kind: 'formula'; formula: string; result: unknown };

const EMPTY: Raw = { kind: 'empty' };

function readCell(ws: Worksheet, row: number, col: number): Raw {
  const v: unknown = ws.getCell(row, col).value;
  if (v === null || v === undefined) return EMPTY;
  if (typeof v === 'number') return { kind: 'number', n: v };
  if (typeof v === 'string') return v.trim() === '' ? EMPTY : { kind: 'text', s: v };
  if (typeof v === 'object') {
    if ('formula' in v || 'sharedFormula' in v) {
      const f = v as { formula?: string; result?: unknown };
      return { kind: 'formula', formula: f.formula ?? '', result: f.result };
    }
    if ('richText' in v) {
      const s = (v as { richText: { text: string }[] }).richText.map((p) => p.text).join('');
      return s.trim() === '' ? EMPTY : { kind: 'text', s };
    }
    if ('text' in v) {
      const s = String((v as { text: unknown }).text ?? '');
      return s.trim() === '' ? EMPTY : { kind: 'text', s };
    }
    if ('error' in v) return { kind: 'text', s: String((v as { error: unknown }).error) };
  }
  const s = String(v);
  return s.trim() === '' ? EMPTY : { kind: 'text', s };
}

function textOf(ws: Worksheet, row: number, col: number): string {
  const raw = readCell(ws, row, col);
  if (raw.kind === 'number') return String(raw.n);
  if (raw.kind === 'text') return raw.s;
  if (raw.kind === 'formula') {
    if (typeof raw.result === 'string') return raw.result;
    if (typeof raw.result === 'number') return String(raw.result);
  }
  return '';
}

function lowerText(ws: Worksheet, row: number, col: number): string {
  return textOf(ws, row, col).trim().toLowerCase();
}

/** Ganze Zahl aus Spalte A, als Zahl oder als Formel mit ganzzahligem Ergebnis. */
function nrOf(ws: Worksheet, row: number): number | null {
  const raw = readCell(ws, row, 1);
  const n = raw.kind === 'number' ? raw.n : raw.kind === 'formula' && typeof raw.result === 'number' ? raw.result : null;
  return n !== null && Number.isInteger(n) ? n : null;
}

/** ExcelJS-Zahl (double) als exakte Bruchzahl mit Vorzeichen. */
function numberToFraction(n: number): Fraction {
  const digits = Math.abs(n).toFixed(10).replace(/\.?0+$/, '');
  const f = Fraction.parse(digits);
  return n < 0 ? f.neg() : f;
}

function textToFraction(s: string): Fraction | null {
  try {
    const { cents } = parseAmountInput(s);
    return new Fraction(BigInt(cents), 100n);
  } catch {
    return null;
  }
}

function cachedValue(result: unknown): Fraction | null {
  if (typeof result === 'number') return numberToFraction(result);
  if (typeof result === 'string') return textToFraction(result);
  return null;
}

function centsOf(f: Fraction): number {
  return Number(f.toCentsRounded());
}

function plainCell(col: number, cents: number, warning: ImportWarningCode | null = null): ParsedCell {
  return { col, cents, kind: 'value', expression: null, linkTo: null, warning };
}

interface Ctx {
  ws: Worksheet;
  saldo: number;
  first: number;
  end: number;
  openingRows: Set<number>;
}

function isCategory(ctx: Ctx, col: number): boolean {
  return col >= 3 && col < ctx.saldo;
}

function inBlock(ctx: Ctx, row: number): boolean {
  return row >= ctx.first && row < ctx.end;
}

function isBookingCategory(ctx: Ctx, addr: CellAddr): boolean {
  return inBlock(ctx, addr.row) && !ctx.openingRows.has(addr.row) && isCategory(ctx, addr.col);
}

interface Eval {
  frac: Fraction;
  cached: boolean;
}

/** Ausgewerteter Wert einer Zelle; null = kein Wert. Zyklen werden als FormulaError('cycle') geworfen. */
function evalCell(ctx: Ctx, row: number, col: number, stack: string[]): Eval | null {
  const key = `${row}:${col}`;
  if (stack.includes(key)) throw new FormulaError('cycle', `Zyklus bei ${key}`);
  const raw = readCell(ctx.ws, row, col);
  if (raw.kind === 'empty') return null;
  if (raw.kind === 'number') return { frac: numberToFraction(raw.n), cached: false };
  if (raw.kind === 'text') {
    const f = textToFraction(raw.s);
    return f === null ? null : { frac: f, cached: false };
  }
  const cached = cachedValue(raw.result);
  try {
    const ast = parseFormula(raw.formula);
    const frac = evaluateFormula(ast, (addr) => resolveRef(ctx, addr, [...stack, key]));
    return { frac, cached: false };
  } catch {
    return cached === null ? null : { frac: cached, cached: true };
  }
}

/** Verweis einer Formel: Kategoriezellen des Blocks werden ausgewertet, alles andere ist der gespeicherte Wert. */
function resolveRef(ctx: Ctx, addr: CellAddr, stack: string[]): Fraction {
  if (inBlock(ctx, addr.row) && isCategory(ctx, addr.col)) {
    const ev = evalCell(ctx, addr.row, addr.col, stack);
    if (ev === null) throw new FormulaError('no_value', `Kein Wert in ${colToLetter(addr.col)}${addr.row}`);
    return ev.frac;
  }
  const raw = readCell(ctx.ws, addr.row, addr.col);
  const value =
    raw.kind === 'number' ? numberToFraction(raw.n)
      : raw.kind === 'text' ? textToFraction(raw.s)
        : raw.kind === 'formula' ? cachedValue(raw.result)
          : null;
  if (value === null) throw new FormulaError('no_value', `Kein Wert in ${colToLetter(addr.col)}${addr.row}`);
  return value;
}

/** Wie eine Zelle für die Einordnung eines Verweises gilt: 'plain' (value/expression), 'formula_refs' oder 'none'. */
function baseKind(ctx: Ctx, row: number, col: number): 'plain' | 'formula_refs' | 'none' {
  const raw = readCell(ctx.ws, row, col);
  if (raw.kind === 'formula') {
    try {
      if (formulaRefs(parseFormula(raw.formula)).length > 0) return 'formula_refs';
    } catch {
      // nicht auswertbar: der gespeicherte Wert zählt, siehe evalCell
    }
  }
  return evalCell(ctx, row, col, []) === null ? 'none' : 'plain';
}

interface Draft {
  cell: ParsedCell;
  candidate: boolean;
}

type Outcome = Draft | 'skip' | 'omit';

function classifyFormula(ctx: Ctx, row: number, col: number, text: string, frac: Fraction): Draft {
  const ast = parseFormula(text);
  const cents = centsOf(frac);
  const refs = formulaRefs(ast);
  const flattened = (warning: ImportWarningCode): Draft => ({
    cell: { col, cents, kind: 'flattened', expression: null, linkTo: null, warning },
    candidate: false,
  });

  if (refs.length === 0) {
    return {
      cell: { col, cents, kind: 'expression', expression: toGermanExpression(text), linkTo: null, warning: null },
      candidate: false,
    };
  }
  if (refs.every((a) => a.row === row && isCategory(ctx, a.col))) {
    return { cell: plainCell(col, cents), candidate: true };
  }
  const target = negatedRef(ast);
  if (target && target.row !== row && isBookingCategory(ctx, target)) {
    const base = baseKind(ctx, target.row, target.col);
    if (base === 'plain') {
      return {
        cell: { col, cents, kind: 'link', expression: null, linkTo: { sheetRow: target.row, col: target.col }, warning: null },
        candidate: false,
      };
    }
    if (base === 'formula_refs') return flattened('link_chain');
  }
  return flattened('formula_flattened');
}

function classifyCell(ctx: Ctx, row: number, col: number, issues: SheetIssue[]): Outcome {
  const raw = readCell(ctx.ws, row, col);
  if (raw.kind === 'number') return { cell: plainCell(col, centsOf(numberToFraction(raw.n))), candidate: false };
  if (raw.kind === 'text') {
    const f = textToFraction(raw.s);
    if (f === null) {
      issues.push({ code: 'not_a_number', sheetRow: row, col });
      return 'skip';
    }
    return { cell: plainCell(col, centsOf(f), 'text_number'), candidate: false };
  }
  if (raw.kind === 'formula') {
    const ev = evalCell(ctx, row, col, []);
    if (ev === null) {
      issues.push({ code: 'formula_no_value', sheetRow: row, col });
      return 'omit';
    }
    if (ev.cached) return { cell: plainCell(col, centsOf(ev.frac), 'formula_cached'), candidate: false };
    return classifyFormula(ctx, row, col, raw.formula, ev.frac);
  }
  return 'skip';
}

// ExcelJS berechnet `columnCount` bei jedem Zugriff über alle Zeilen. Deshalb einmal lesen, nie in der Schleifenbedingung.
function isBlank(ws: Worksheet): boolean {
  const rows = ws.rowCount;
  const cols = ws.columnCount;
  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= cols; c++) {
      if (readCell(ws, r, c).kind !== 'empty') return false;
    }
  }
  return true;
}

function findHeader(ws: Worksheet): number | null {
  const last = Math.min(20, ws.rowCount);
  for (let r = 1; r <= last; r++) {
    if (NR_HEADERS.includes(lowerText(ws, r, 1)) && textOf(ws, r, 2).trim() !== '') return r;
  }
  return null;
}

function findSaldo(ws: Worksheet, headerRow: number): number {
  for (let c = ws.columnCount; c >= 1; c--) {
    if (readCell(ws, headerRow, c).kind !== 'empty') return c;
  }
  return 0;
}

function findBilanz(ws: Worksheet, headerRow: number): number | null {
  const rows = ws.rowCount;
  const cols = ws.columnCount;
  for (let r = headerRow + 1; r <= rows; r++) {
    for (let c = 1; c <= cols; c++) {
      if (END_MARKERS.includes(lowerText(ws, r, c))) return r;
    }
  }
  return null;
}

function findDepot(ws: Worksheet, headerRow: number): number | null {
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    if (DEPOT_MARKERS.includes(lowerText(ws, r, 2))) return r;
  }
  return null;
}

function accountOf(ws: Worksheet, row: number, saldo: number): string | null {
  return textOf(ws, row, saldo + 1).trim() || null;
}

/** Ein Blatt. Liefert `{ skipped }`, wenn es kein Ledger ist oder leer ist. */
export function parseSheet(ws: Worksheet): ParsedSheet | { skipped: 'no_ledger' | 'empty' } {
  if (isBlank(ws)) return { skipped: 'empty' };
  const headerRow = findHeader(ws);
  if (headerRow === null) return { skipped: 'no_ledger' };
  const saldo = findSaldo(ws, headerRow);
  if (saldo < 4) return { skipped: 'no_ledger' };

  const issues: SheetIssue[] = [];
  const mainRow = headerRow - 1;
  const columns: SheetColumn[] = [];
  for (let col = 3; col < saldo; col++) {
    const main = normalizeLabel(mainRow >= 1 ? textOf(ws, mainRow, col) : '');
    const sub = normalizeLabel(textOf(ws, headerRow, col));
    columns.push({ col, letter: colToLetter(col), main, sub, label: `${normalizeLabel(main)}/${normalizeLabel(sub)}` });
  }

  const bilanz = findBilanz(ws, headerRow);
  const end = bilanz ?? findDepot(ws, headerRow) ?? ws.rowCount + 1;
  if (bilanz === null) issues.push({ code: 'no_end_marker', sheetRow: null, col: null });

  const ctx: Ctx = { ws, saldo, first: headerRow + 1, end, openingRows: new Set() };
  for (let r = ctx.first; r < ctx.end; r++) {
    if (OPENING_LABELS.includes(lowerText(ws, r, 2))) ctx.openingRows.add(r);
  }
  const openingRow = ctx.openingRows.size > 0 ? Math.min(...ctx.openingRows) : null;
  const openingRaw = openingRow === null ? null : readCell(ws, openingRow, saldo);
  const derived = openingRaw?.kind === 'formula' && DERIVED_OPENING.test(openingRaw.formula);
  const opening =
    openingRow === null
      ? null
      : {
        account: accountOf(ws, openingRow, saldo),
        cents: centsOf(evalCell(ctx, openingRow, saldo, [])?.frac ?? new Fraction(0n, 1n)),
        ...(derived ? { derived: true } : {}),
      };

  const rows: ParsedRow[] = [];
  const seenNr = new Set<number>();
  for (let r = ctx.first; r < ctx.end; r++) {
    if (ctx.openingRows.has(r)) continue;
    const catCols: number[] = [];
    for (let c = 3; c < saldo; c++) {
      if (readCell(ws, r, c).kind !== 'empty') catCols.push(c);
    }
    if (catCols.length === 0) continue;

    const drafts: Draft[] = [];
    let omitted = false;
    for (const c of catCols) {
      const outcome = classifyCell(ctx, r, c, issues);
      if (outcome === 'omit') {
        omitted = true;
        break;
      }
      if (outcome !== 'skip') drafts.push(outcome);
    }
    if (omitted) continue;

    const nr = nrOf(ws, r);
    let excelNr: number;
    if (nr === null) {
      issues.push({ code: 'missing_nr', sheetRow: r, col: 1 });
      excelNr = -r;
    } else if (seenNr.has(nr)) {
      issues.push({ code: 'duplicate_nr', sheetRow: r, col: 1 });
      excelNr = -r;
    } else {
      seenNr.add(nr);
      excelNr = nr;
    }

    const cells = drafts.map((d) => d.cell);
    const candidates = drafts.filter((d) => d.candidate);
    let totalCents: number | null = null;
    let remainderCol: number | null = null;
    if (candidates.length === 1) {
      totalCents = cells.reduce((sum, c) => sum + c.cents, 0);
      remainderCol = candidates[0]!.cell.col;
    } else if (candidates.length > 1) {
      for (const d of candidates) {
        d.cell.kind = 'flattened';
        d.cell.warning = 'split_ambiguous';
      }
    }

    rows.push({
      sheetRow: r,
      excelNr,
      text: textOf(ws, r, 2).trim(),
      account: accountOf(ws, r, saldo),
      totalCents,
      remainderCol,
      cells,
    });
  }

  for (const row of rows) {
    for (const cell of row.cells) {
      if (cell.warning) issues.push({ code: cell.warning, sheetRow: row.sheetRow, col: cell.col });
    }
  }
  const balances = parseBalanceBlock(ws, bilanz ?? headerRow + 1, issues);
  const deposits = parseDepositBlock(ws, bilanz ?? headerRow + 1, issues);
  const portfolio = parsePortfolioBlock(ws, bilanz ?? headerRow + 1, issues);
  issues.sort((a, b) => (a.sheetRow ?? 0) - (b.sheetRow ?? 0) || (a.col ?? 0) - (b.col ?? 0));

  return {
    name: ws.name,
    month: parseSheetMonth(ws.name),
    hidden: ws.state !== 'visible',
    columns,
    rows,
    opening,
    issues,
    balances,
    deposits,
    portfolio,
  };
}
