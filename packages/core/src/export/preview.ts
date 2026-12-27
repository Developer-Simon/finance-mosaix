import ExcelJS from 'exceljs';
import { colToLetter } from '../import/formula';
import type { Db } from '../db/database';
import { exportFileName, LABELS } from './labels';
import { buildYearModel } from './model';
import type { ExportLanguage, ExportOptions, ExportPreview, PreviewCell, PreviewRow, PreviewSheet } from './types';
import { writeYearWorkbook } from './write';

export const PREVIEW_COLS = 10;
export const PREVIEW_BOOKINGS = 5;
const OVERVIEW_ROWS = 14;
const ELLIPSIS = '…';

/** Vorschau: die Arbeitsmappe wird geschrieben, wieder eingelesen und pro Blatt ausgeschnitten. */
export async function exportPreview(db: Db, opts: ExportOptions): Promise<ExportPreview> {
  const model = buildYearModel(db, opts);
  const data = await writeYearWorkbook(model);
  const wb = new ExcelJS.Workbook();
  const buffer: unknown = Buffer.from(data);
  await wb.xlsx.load(buffer as Parameters<ExcelJS.Xlsx['load']>[0]);

  const sheets = wb.worksheets.map((ws, index): PreviewSheet => {
    if (index === 0) return overviewPreview(ws, opts.language);
    const month = model.months[index - 1]!;
    return monthPreview(ws, opts.language, month.sheetName, month.month, month.rows.length);
  });
  return { fileName: exportFileName(opts), sheets };
}

/** Monatsübersicht: die ersten Zeilen und Spalten. */
function overviewPreview(ws: ExcelJS.Worksheet, language: ExportLanguage): PreviewSheet {
  const shown = Math.min(ws.columnCount, PREVIEW_COLS);
  const rows = rowNumbers(1, Math.min(ws.rowCount, OVERVIEW_ROWS)).map((r) => rowOf(ws, r, shown, language));
  return { name: LABELS[language].overview, month: null, bookings: 0, columns: columnsOf(ws.columnCount), rows };
}

/**
 * Monatsblatt: Kopf bis „Nr.“, Anfangskapital, die ersten Buchungszeilen, ggf. „…“, dann „Bilanz:“ und
 * die Summenzeile darunter. Ohne Ellipse, wenn nicht mehr Datenzeilen als Ausschnitt vorhanden sind.
 */
function monthPreview(ws: ExcelJS.Worksheet, language: ExportLanguage, name: string, month: string, bookings: number): PreviewSheet {
  const labels = LABELS[language];
  const shown = Math.min(ws.columnCount, PREVIEW_COLS);
  const nrRow = findRow(ws, labels.nr);
  const endRow = findRow(ws, labels.end);
  if (nrRow < 0 || endRow < 0) throw new Error(`Unexpected layout in sheet ${name}`);

  const dataFirst = nrRow + 2;                       // nach „Nr.“ und „Anfangskapital“
  const dataCount = endRow - dataFirst;
  const rows: PreviewRow[] = [
    ...rowNumbers(1, nrRow + 1).map((r) => rowOf(ws, r, shown, language)),
    ...rowNumbers(dataFirst, dataFirst + Math.min(dataCount, PREVIEW_BOOKINGS) - 1).map((r) => rowOf(ws, r, shown, language)),
  ];
  if (dataCount > PREVIEW_BOOKINGS) rows.push({ label: ELLIPSIS, cells: emptyCells(shown) });
  const balance = rowOf(ws, endRow, shown, language);
  // „Bilanz:“ steht in der Cash-Spalte, die der Ausschnitt nicht zeigt: dann als Text in Spalte B.
  if (!balance.cells.some((c) => c.text === labels.end)) {
    balance.cells = [balance.cells[0]!, { text: labels.end, bold: true }, ...balance.cells.slice(2)];
  }
  rows.push(balance, ...rowNumbers(endRow + 1, ws.rowCount).map((r) => rowOf(ws, r, shown, language)));
  return { name, month, bookings, columns: columnsOf(ws.columnCount), rows };
}

/** Zeilennummern von `from` bis einschließlich `to`. */
function rowNumbers(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}

/** Erste Zeile, in der irgendeine Zelle genau `text` enthält; -1 wenn keine. */
function findRow(ws: ExcelJS.Worksheet, text: string): number {
  for (let r = 1; r <= ws.rowCount; r++) {
    for (let c = 1; c <= ws.columnCount; c++) {
      if (ws.getCell(r, c).text === text) return r;
    }
  }
  return -1;
}

/** Spaltenbuchstaben, höchstens PREVIEW_COLS; bei mehr Spalten endet die Liste mit „…“. */
function columnsOf(total: number): string[] {
  const letters = Array.from({ length: Math.min(total, PREVIEW_COLS) }, (_, i) => colToLetter(i + 1));
  return total > PREVIEW_COLS ? [...letters, ELLIPSIS] : letters;
}

const emptyCells = (count: number): PreviewCell[] => Array.from({ length: count }, () => ({ text: '' }));

function rowOf(ws: ExcelJS.Worksheet, r: number, shown: number, language: ExportLanguage): PreviewRow {
  const cells: PreviewCell[] = [];
  for (let c = 1; c <= shown; c++) {
    const cell = ws.getCell(r, c);
    if (cell.isMerged && cell.master.address !== cell.address) continue;   // überdeckt
    cells.push(cellOf(ws, cell, c, shown, language));
  }
  return { label: String(r), cells };
}

function cellOf(ws: ExcelJS.Worksheet, cell: ExcelJS.Cell, c0: number, shown: number, language: ExportLanguage): PreviewCell {
  const preview: PreviewCell = { text: textOf(cell, language) };
  if (cell.type === ExcelJS.ValueType.Formula) preview.formula = true;
  if (cell.font?.bold) preview.bold = true;
  const horizontal = cell.alignment?.horizontal;
  if (horizontal === 'left' || horizontal === 'center' || horizontal === 'right') preview.align = horizontal;
  if (cell.isMerged) {
    // Verbundene Zellen: Breite bis zur letzten Spalte des Ausschnitts
    let span = 1;
    for (let c = c0 + 1; c <= shown; c++) {
      const next = ws.getCell(cell.row, c);
      if (!next.isMerged || next.master.address !== cell.address) break;
      span++;
    }
    if (span > 1) preview.span = span;
  }
  return preview;
}

const formatters: Record<ExportLanguage, Intl.NumberFormat> = {
  de: new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }),
  en: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'EUR' }),
};

/** Anzeigetext: Formeln mit „=“, Beträge im Währungsformat, sonst der Zelltext. */
function textOf(cell: ExcelJS.Cell, language: ExportLanguage): string {
  if (cell.type === ExcelJS.ValueType.Formula) return `=${cell.formula ?? ''}`;
  if (cell.value instanceof Date) return dateTextOf(cell.value, language);
  if (typeof cell.value === 'number') {
    if (cell.numFmt?.includes('€')) return formatters[language].format(cell.value);
    if (cell.numFmt?.includes('%')) return percentOf(cell.value, language);
    return String(cell.value);
  }
  return cell.text;
}

/** Datum in UTC, wie es im Blatt steht: de 15.12.2026, en 2026-12-15. */
function dateTextOf(date: Date, language: ExportLanguage): string {
  const iso = date.toISOString().slice(0, 10);
  if (language === 'en') return iso;
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

/** Prozent mit zwei Nachkommastellen; de mit Komma und geschütztem Leerzeichen vor dem %-Zeichen. */
const percentFormatters: Record<ExportLanguage, Intl.NumberFormat> = {
  de: new Intl.NumberFormat('de-DE', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 3 }),
  en: new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 3 }),
};
function percentOf(value: number, language: ExportLanguage): string {
  return percentFormatters[language].format(value).replace('\u00a0', ' ');
}
