import type ExcelJS from 'exceljs';
import type { DepositMonthRow } from '../deposits/monthRow';
import { colToLetter } from '../import/formula';
import { LABELS } from './labels';
import { excelFormulaOf } from './rows';
import type { ExportLanguage } from './types';

export const MONEY = '#,##0.00 "€";[Red]-#,##0.00 "€"';
const MARK_FILL = 'FFECEBFC';
const ROW_FILL = 'FFF7F6FE';

const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const shrink = (cell: ExcelJS.Cell): void => { cell.alignment = { ...cell.alignment, shrinkToFit: true }; };

/** Linke Spalte der Festgeld-Tabelle: cash−6 bei vollständiger Tabelle, sonst cash−2. */
export const depositNameColumn = (cash: number): number => (cash - 6 >= 1 ? cash - 6 : cash - 2);

/**
 * Festgeld-Tabelle unter der Kontostandkontrolle. Spalten cash−6 bis cash (Name, Zins, fällig, Anfang,
 * Zu/Ab, Zinsen, Stand). Reichen die Kategoriespalten nicht, nur Name (cash−2) und Stand (cash) ohne
 * Kopfzeile; dann wird nur in diesen Spalten geschrieben, die Stand-Zelle ist eine Zahl oder der
 * gespeicherte Ausdruck. Liefert die nächste freie Zeile (Summe + 2).
 */
export function writeDepositTable(
  ws: ExcelJS.Worksheet,
  language: ExportLanguage,
  rows: DepositMonthRow[],
  place: { row: number; cash: number },
): number {
  const labels = LABELS[language];
  const { row: mark, cash } = place;
  const full = cash - 6 >= 1;
  const nameCol = depositNameColumn(cash);
  const L = (col: number): string => colToLetter(col);
  const firstData = full ? mark + 2 : mark + 1;
  const lastData = firstData + rows.length - 1;
  const sum = lastData + 2;

  // Marke über die ganze Breite, fett, mit Füllung
  ws.mergeCells(mark, nameCol, mark, cash);
  ws.getCell(mark, nameCol).value = labels.fixedDeposit;
  ws.getCell(mark, nameCol).font = { name: 'Calibri', size: 11, bold: true };
  for (let c = nameCol; c <= cash; c++) ws.getCell(mark, c).fill = fill(MARK_FILL);

  if (full) {
    const heads = [labels.depositName, labels.depositRate, labels.depositDue, labels.depositStart,
      labels.depositMoves, labels.depositInterest, labels.balance];
    heads.forEach((text, i) => {
      const cell = ws.getCell(mark + 1, nameCol + i);
      cell.value = text;
      cell.fill = fill(MARK_FILL);
      cell.font = { name: 'Calibri', size: 11, bold: true };
      shrink(cell);
    });
  }

  rows.forEach((d, idx) => {
    const r = firstData + idx;
    const name = ws.getCell(r, nameCol);
    name.value = d.name;
    name.fill = fill(ROW_FILL);
    shrink(name);

    if (full) {
      const rate = ws.getCell(r, cash - 5);
      const due = ws.getCell(r, cash - 4);
      if (d.rateMilli !== null) {
        rate.value = d.rateMilli / 100000;
        rate.numFmt = '0.00# %';
      }
      if (d.maturity !== null) {
        due.value = new Date(`${d.maturity}T00:00:00Z`);
        due.numFmt = language === 'de' ? 'dd.mm.yyyy' : 'yyyy-mm-dd';
      }
      const amounts = [ws.getCell(r, cash - 3), ws.getCell(r, cash - 2), ws.getCell(r, cash - 1)];
      amounts[0]!.value = d.startCents / 100;
      amounts[1]!.value = d.movesCents / 100;
      amounts[2]!.value = d.interestCents / 100;
      for (const cell of amounts) cell.numFmt = MONEY;
      for (const cell of [rate, due, ...amounts]) {
        cell.fill = fill(ROW_FILL);
        shrink(cell);
      }
    }

    const stand = ws.getCell(r, cash);
    const result = d.stand.cents / 100;
    if (d.stand.expression !== null) {
      stand.value = { formula: excelFormulaOf(d.stand.expression), result };
    } else if (full) {
      stand.value = { formula: `${L(cash - 3)}${r}+${L(cash - 2)}${r}+${L(cash - 1)}${r}`, result };
    } else {
      stand.value = result;
    }
    stand.numFmt = MONEY;
    stand.fill = fill(ROW_FILL);
    shrink(stand);
  });

  // Leerzeile, dann Summe des Stands
  const total = rows.reduce((s, d) => s + d.stand.cents, 0);
  ws.getCell(sum, cash - 1).value = labels.sum;
  ws.getCell(sum, cash).value = { formula: `SUM(${L(cash)}${firstData}:${L(cash)}${lastData})`, result: total / 100 };
  ws.getCell(sum, cash).numFmt = MONEY;
  return sum + 2;
}
