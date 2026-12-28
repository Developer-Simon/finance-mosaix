import type ExcelJS from 'exceljs';
import { colToLetter } from '../import/formula';
import type { PortfolioTable } from '../portfolio/monthTable';
import { MONEY } from './depositTable';
import { LABELS } from './labels';
import type { ExportLanguage } from './types';

export interface PortfolioPlace { row: number }

const QUANTITY_FORMAT = '0.########';
const PRICE_FORMAT = '#,##0.00#### "€"';
const PERCENT_FORMAT = '0.00 %';
const MARK_FILL = 'FFECEBFC';
const CARRIED_FILL = 'FFFFFF00';
const SPARE_ROWS = 10;
// Spalten A bis J
const LAST_COL = 10;

const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const bold = { name: 'Calibri', size: 11, bold: true };

/**
 * Depot-Block eines Monats ab Zeile `place.row`: Marke, Kopf, Kaufwert, Positionen, zehn Vorratszeilen,
 * Beschriftungen und Summen. Der Kaufwert verweist auf die Summe des Vormonatsblatts (`previous`, ohne „=“),
 * ohne Vormonatsblock steht die Zahl. Liefert die Zeile der Summe „Wert“.
 */
export function writePortfolioTable(
  ws: ExcelJS.Worksheet,
  language: ExportLanguage,
  table: PortfolioTable,
  place: PortfolioPlace,
  previous: string | null,
): number {
  const labels = LABELS[language];
  const mark = place.row;
  const head = mark + 2;
  const purchase = mark + 3;
  const first = mark + 4;
  const lastData = first + table.rows.length + SPARE_ROWS - 1;
  const labelRow = lastData + 2;
  const sum = labelRow + 1;
  const purchaseEuro = table.purchaseCents / 100;
  const J = (row: number): string => `J${row}`;

  // Marke über die Breite des Blocks
  ws.getCell(mark, 2).value = labels.portfolio;
  ws.getCell(mark, 2).font = bold;
  for (let c = 1; c <= LAST_COL; c++) ws.getCell(mark, c).fill = fill(MARK_FILL);

  // Kopf
  const heads = [
    labels.nr, labels.text, labels.positionCode, labels.positionQuantity, labels.positionPrevious, labels.positionPrice,
    'Δ [€]', 'Δ [%]', labels.positionTotal, labels.portfolioValue,
  ];
  heads.forEach((text, i) => {
    const cell = ws.getCell(head, i + 1);
    cell.value = text;
    cell.font = bold;
    cell.border = { bottom: { style: 'thin' } };
  });

  // Kaufwert: Zahl oder Verweis auf den Vormonat
  ws.getCell(purchase, 2).value = labels.purchaseValue;
  ws.getCell(purchase, 2).font = bold;
  ws.getCell(purchase, LAST_COL).value = previous === null ? purchaseEuro : { formula: previous, result: purchaseEuro };
  ws.getCell(purchase, LAST_COL).numFmt = MONEY;

  let runValue = purchaseEuro;
  let totalValue = 0;
  for (let r = first; r <= lastData; r++) {
    const idx = r - first;
    const row = table.rows[idx];
    const quantity = row ? row.quantity / 1e8 : null;
    const previousEuro = row?.previousMicro == null ? null : row.previousMicro / 1e6;
    const priceEuro = row?.micro == null ? null : row.micro / 1e6;

    ws.getCell(r, 1).value = idx + 1;
    if (row) {
      ws.getCell(r, 2).value = row.name;
      if (row.code !== null) ws.getCell(r, 3).value = row.code;
      ws.getCell(r, 4).value = quantity;
      ws.getCell(r, 4).numFmt = QUANTITY_FORMAT;
    }
    if (previousEuro !== null) {
      ws.getCell(r, 5).value = previousEuro;
      ws.getCell(r, 5).numFmt = PRICE_FORMAT;
    }
    if (priceEuro !== null) {
      ws.getCell(r, 6).value = priceEuro;
      ws.getCell(r, 6).numFmt = PRICE_FORMAT;
      // Fortgeschriebener Kurs: gelbe Zelle
      if (row?.carried) ws.getCell(r, 6).fill = fill(CARRIED_FILL);
    }

    // Δ [€] = (Kurs − Kurs alt) × Stück
    const delta = ((priceEuro ?? 0) - (previousEuro ?? 0)) * (quantity ?? 0);
    ws.getCell(r, 7).value = { formula: `(F${r}-E${r})*D${r}`, result: delta };
    ws.getCell(r, 7).numFmt = MONEY;

    // Δ [%]: „/“ bei Kurs 0 oder ohne Kurs alt. Ohne Kurs alt mit Kurs wäre die Formel ein Fehler, daher Text.
    const pct = priceEuro === null || priceEuro === 0 ? '/' : previousEuro === null ? null : priceEuro / previousEuro - 1;
    if (previousEuro === null && priceEuro !== null && priceEuro !== 0) {
      ws.getCell(r, 8).value = '/';
    } else {
      ws.getCell(r, 8).value = { formula: `IF(NOT(F${r}=0),F${r}/E${r}-1,"/")`, result: pct ?? '/' };
    }
    ws.getCell(r, 8).numFmt = PERCENT_FORMAT;

    // Gesamtwert: bei Verkauf die Zahl 0, sonst Stück × Kurs
    if (row?.sold) {
      ws.getCell(r, 9).value = 0;
    } else {
      const value = (quantity ?? 0) * (priceEuro ?? 0);
      ws.getCell(r, 9).value = { formula: `D${r}*F${r}`, result: value };
      totalValue += value;
    }
    ws.getCell(r, 9).numFmt = MONEY;

    // Depotwert läuft vom Kaufwert über die Δ-Werte
    runValue += delta;
    ws.getCell(r, LAST_COL).value = { formula: `${J(r - 1)}+G${r}`, result: runValue };
    ws.getCell(r, LAST_COL).numFmt = MONEY;
  }

  // Beschriftungen unter der Tabelle, darunter die Werte
  ws.getCell(labelRow, 7).value = labels.resultPercent;
  ws.getCell(labelRow, 8).value = labels.resultEuro;
  ws.getCell(labelRow, 9).value = labels.valueEuro;
  ws.getCell(labelRow, LAST_COL).value = labels.portfolioValue;
  for (let c = 7; c <= LAST_COL; c++) ws.getCell(labelRow, c).font = bold;

  const range = `I${first}:I${lastData}`;
  const deltaEuro = totalValue - purchaseEuro;
  ws.getCell(sum, 7).value = table.purchaseCents === 0
    ? '/'
    : { formula: `((${J(purchase)}+H${sum})/${J(purchase)})-1`, result: deltaEuro / purchaseEuro };
  ws.getCell(sum, 7).numFmt = PERCENT_FORMAT;
  ws.getCell(sum, 8).value = { formula: `SUM(${range})-${J(purchase)}`, result: deltaEuro };
  ws.getCell(sum, 8).numFmt = MONEY;
  ws.getCell(sum, 9).value = { formula: `SUM(${range})`, result: totalValue };
  ws.getCell(sum, 9).numFmt = MONEY;
  ws.getCell(sum, LAST_COL).value = { formula: `${J(lastData)}`, result: runValue };
  ws.getCell(sum, LAST_COL).numFmt = MONEY;
  for (let c = 7; c <= LAST_COL; c++) ws.getCell(sum, c).font = bold;

  return sum;
}
