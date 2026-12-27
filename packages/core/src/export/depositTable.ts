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

/**
 * Festgeld-Tabelle unter der Kontostandkontrolle. Spalten cash−6 bis cash (Name, Zins, fällig, Anfang,
 * Zu/Ab, Zinsen, Stand); reichen die Kategoriespalten nicht, nur Name und Stand ohne Kopfzeile.
 */
export function writeDepositTable(
  ws: ExcelJS.Worksheet,
  language: ExportLanguage,
  rows: DepositMonthRow[],
  place: { row: number; cash: number },
): void {
  const labels = LABELS[language];
  const { row: mark, cash } = place;
  const full = cash - 6 >= 1;
  const nameCol = full ? cash - 6 : cash - 2;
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
    const cells = {
      name: ws.getCell(r, nameCol),
      rate: ws.getCell(r, cash - 5),
      due: ws.getCell(r, cash - 4),
      start: ws.getCell(r, cash - 3),
      moves: ws.getCell(r, cash - 2),
      interest: ws.getCell(r, cash - 1),
      stand: ws.getCell(r, cash),
    };
    cells.name.value = d.name;
    if (full) {
      if (d.rateMilli !== null) {
        cells.rate.value = d.rateMilli / 100000;
        cells.rate.numFmt = '0.00# %';
      }
      if (d.maturity !== null) {
        cells.due.value = new Date(`${d.maturity}T00:00:00Z`);
        cells.due.numFmt = language === 'de' ? 'dd.mm.yyyy' : 'yyyy-mm-dd';
      }
      cells.start.value = d.startCents / 100;
      cells.moves.value = d.movesCents / 100;
      cells.interest.value = d.interestCents / 100;
      for (const cell of [cells.start, cells.moves, cells.interest]) cell.numFmt = MONEY;
    }
    const result = d.stand.cents / 100;
    cells.stand.value = d.stand.expression === null
      ? { formula: `${L(cash - 3)}${r}+${L(cash - 2)}${r}+${L(cash - 1)}${r}`, result }
      : { formula: excelFormulaOf(d.stand.expression), result };
    cells.stand.numFmt = MONEY;

    for (const cell of Object.values(cells)) {
      cell.fill = fill(ROW_FILL);
      shrink(cell);
    }
  });

  // Leerzeile, dann Summe des Stands
  const total = rows.reduce((s, d) => s + d.stand.cents, 0);
  ws.getCell(sum, cash - 1).value = labels.sum;
  ws.getCell(sum, cash).value = { formula: `SUM(${L(cash)}${firstData}:${L(cash)}${lastData})`, result: total / 100 };
  ws.getCell(sum, cash).numFmt = MONEY;
}
