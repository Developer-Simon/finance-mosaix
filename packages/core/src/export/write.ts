import ExcelJS from 'exceljs';
import { colToLetter } from '../import/formula';
import { LABELS } from './labels';
import { euroLiteral } from './rows';
import type { ExportCell, ExportMonth, ExportRow, YearModel } from './types';

const MONEY = '#,##0.00 "€";[Red]-#,##0.00 "€"';
const FIRST_CAT_COL = 3;   // Spalte C
const FIRST_ROW = 5;       // erste Buchungszeile

/** Spaltennummern und Zeilen eines Monatsblatts; k = Anzahl Kategorie-Spalten. */
interface MonthLayout { k: number; cash: number; acct: number; lastCat: number; last: number; marker: number; sums: number }

function layoutOf(model: YearModel, month: ExportMonth): MonthLayout {
  const k = model.columns.length;
  const last = 4 + month.rowCount;
  const marker = last + 1;
  return { k, cash: 3 + k, acct: 4 + k, lastCat: 2 + k, last, marker, sums: marker + 1 };
}

const quoteSheet = (name: string): string => `'${name.replace(/'/g, "''")}'`;
const quoteString = (text: string): string => `"${text.replace(/"/g, '""')}"`;
const addressOf = (col: number, row: number): string => `${colToLetter(col)}${row}`;
const catColumnOf = (col: number): number => FIRST_CAT_COL + col;

/** Arbeitsmappe eines Jahres: zwölf Monatsblätter und die Monatsübersicht. */
export async function writeYearWorkbook(model: YearModel): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.calcProperties.fullCalcOnLoad = true;
  model.months.forEach((month, index) => writeMonthSheet(wb, model, month, index));
  writeOverview(wb, model);
  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

function writeMonthSheet(wb: ExcelJS.Workbook, model: YearModel, month: ExportMonth, index: number): void {
  const labels = LABELS[model.language];
  const ws = wb.addWorksheet(month.sheetName);
  const { k, cash, acct, lastCat, marker, sums } = layoutOf(model, month);
  const cashL = colToLetter(cash);
  const lastCatL = colToLetter(lastCat);

  ws.getColumn(1).width = 4.71;
  ws.getColumn(2).width = 36;
  for (let c = FIRST_CAT_COL; c <= cash; c++) ws.getColumn(c).width = 11.71;
  ws.getColumn(acct).width = 16;
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }];

  // Zeile 1: Titel
  ws.getCell(1, 2).value = labels.title;
  ws.getCell(1, 2).font = { name: 'Calibri', size: 11, bold: true };

  // Zeile 2: Hauptkategorien, aufeinanderfolgende gleiche Namen verbunden
  const cols = model.columns;
  let i = 0;
  while (i < k) {
    const main = cols[i]!.main;
    let j = i;
    while (main !== '' && j + 1 < k && cols[j + 1]!.main === main) j++;
    if (main !== '') {
      const first = catColumnOf(i);
      const lastC = catColumnOf(j);
      if (j > i) ws.mergeCells(2, first, 2, lastC);
      ws.getCell(2, first).value = main;
      ws.getCell(2, first).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(2, first).border = { left: { style: 'thin' } };
      ws.getCell(2, lastC).border = { ...ws.getCell(2, lastC).border, right: { style: 'thin' } };
    }
    i = j + 1;
  }

  // Zeile 3: Kopf
  ws.getCell(3, 1).value = labels.nr;
  ws.getCell(3, 2).value = labels.text;
  cols.forEach((col, idx) => { ws.getCell(3, catColumnOf(idx)).value = col.sub; });
  ws.getCell(3, cash).value = labels.cash;
  for (let c = 1; c <= acct; c++) {
    const cell = ws.getCell(3, c);
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = { ...cell.border, bottom: { style: 'thin' } };
  }

  // Zeile 4: Anfangskapital, Verknüpfung auf die Monatsübersicht
  ws.getCell(4, 2).value = labels.opening;
  ws.getCell(4, cash).value = {
    formula: `${quoteSheet(labels.overview)}!B${3 + index + 1}`,
    result: month.startCents / 100,
  };
  ws.getCell(4, cash).numFmt = MONEY;
  if (month.openingAccount !== null) ws.getCell(4, acct).value = month.openingAccount;

  // Zeilen 5 … last: Buchungen und Leerzeilen, Cash läuft fort
  const colTotals = new Array<number>(k).fill(0);
  let runCash = month.startCents;
  let prevNr = 0;
  for (let idx = 0; idx < month.rowCount; idx++) {
    const r = FIRST_ROW + idx;
    const row: ExportRow | undefined = month.rows[idx];
    const nr = row ? row.nr : prevNr + 1;
    prevNr = nr;
    ws.getCell(r, 1).value = nr;

    let rowCents = 0;
    if (row) {
      ws.getCell(r, 2).value = row.text;
      if (row.account !== '') ws.getCell(r, acct).value = row.account;
      for (const cell of row.cells) {
        writeCell(ws, r, cell, row.cells);
        rowCents += cell.cents;
        colTotals[cell.col] = (colTotals[cell.col] ?? 0) + cell.cents;
      }
    }
    runCash += rowCents;
    ws.getCell(r, cash).value = {
      formula: `$${cashL}${r - 1}+(SUM(C${r}:${lastCatL}${r}))`,
      result: runCash / 100,
    };
    ws.getCell(r, cash).numFmt = MONEY;
  }

  // Bilanz
  ws.getCell(marker, cash).value = labels.end;
  for (let j = 0; j < k; j++) {
    const c = catColumnOf(j);
    const letter = colToLetter(c);
    ws.getCell(sums, c).value = { formula: `SUM(${letter}${FIRST_ROW}:${letter}${marker})`, result: colTotals[j]! / 100 };
    ws.getCell(sums, c).numFmt = MONEY;
  }
  const total = colTotals.reduce((s, v) => s + v, 0);
  ws.getCell(sums, cash).value = { formula: `SUM(C${sums}:${lastCatL}${sums})`, result: total / 100 };
  ws.getCell(sums, cash).numFmt = MONEY;
}

/** Schreibt eine Zelle einer Buchung; rowCells dient der Auflösung des Rests. */
function writeCell(ws: ExcelJS.Worksheet, r: number, cell: ExportCell, rowCells: ExportCell[]): void {
  const c = catColumnOf(cell.col);
  const result = cell.cents / 100;
  switch (cell.kind) {
    case 'value':
      ws.getCell(r, c).value = result;
      break;
    case 'expression':
      ws.getCell(r, c).value = { formula: cell.formula, result };
      break;
    case 'remainder': {
      const others = rowCells.filter((o) => o !== cell);
      const formula = euroLiteral(cell.totalCents) + others.map((o) => `-${addressOf(catColumnOf(o.col), r)}`).join('');
      ws.getCell(r, c).value = { formula, result };
      break;
    }
    case 'link':
      ws.getCell(r, c).value = {
        formula: `-${addressOf(catColumnOf(cell.target.col), FIRST_ROW + cell.target.rowIndex)}`,
        result,
      };
      break;
  }
  ws.getCell(r, c).numFmt = MONEY;
}

/** Monatsübersicht: je Monat Anfang, Änderung, Ende, Stand laut Excel und je Konto die Änderung. */
function writeOverview(wb: ExcelJS.Workbook, model: YearModel): void {
  const labels = LABELS[model.language];
  const ws = wb.addWorksheet(labels.overview);
  const accountCol = (j: number): number => 6 + j;
  const lastCol = 5 + model.accounts.length;

  ws.getCell(1, 1).value = `${labels.overview} ${model.year}`;
  ws.getCell(1, 1).font = { name: 'Calibri', size: 11, bold: true };

  const headers = [labels.month, labels.start, labels.change, labels.endValue, labels.perExcel, ...model.accounts.map((n) => `Δ ${n}`)];
  headers.forEach((text, idx) => { ws.getCell(3, idx + 1).value = text; });
  for (let c = 1; c <= lastCol; c++) {
    const cell = ws.getCell(3, c);
    cell.font = { name: 'Calibri', size: 11, bold: true };
    cell.border = { bottom: { style: 'thin' } };
  }

  const monthCount = model.months.length;
  const totalRow = 4 + monthCount;
  const totals = new Array<number>(model.accounts.length).fill(0);
  let totalChange = 0;

  model.months.forEach((m, i) => {
    const r = 4 + i;
    const sheet = quoteSheet(m.sheetName);
    const { cash, acct, lastCat, last, sums } = layoutOf(model, m);
    const acctL = colToLetter(acct);
    const lastCatL = colToLetter(lastCat);

    ws.getCell(r, 1).value = m.sheetName;
    ws.getCell(r, 2).value = i === 0 ? m.startCents / 100 : { formula: `D${r - 1}`, result: m.startCents / 100 };
    ws.getCell(r, 3).value = { formula: `${sheet}!${colToLetter(cash)}${sums}`, result: m.changeCents / 100 };
    ws.getCell(r, 4).value = { formula: `B${r}+C${r}`, result: (m.startCents + m.changeCents) / 100 };
    if (m.storedStartCents !== null) ws.getCell(r, 5).value = m.storedStartCents / 100;

    model.accounts.forEach((name, j) => {
      const change = m.accountChanges[j] ?? 0;
      ws.getCell(r, accountCol(j)).value = {
        formula: `SUMPRODUCT((${sheet}!$${acctL}$${FIRST_ROW}:$${acctL}$${last}=${quoteString(name)})*${sheet}!$C$${FIRST_ROW}:$${lastCatL}$${last})`,
        result: change / 100,
      };
      totals[j] = (totals[j] ?? 0) + change;
    });
    totalChange += m.changeCents;
  });

  ws.getCell(totalRow, 1).value = labels.total;
  ws.getCell(totalRow, 3).value = { formula: `SUM(C4:C${totalRow - 1})`, result: totalChange / 100 };
  model.accounts.forEach((_, j) => {
    const letter = colToLetter(accountCol(j));
    ws.getCell(totalRow, accountCol(j)).value = { formula: `SUM(${letter}4:${letter}${totalRow - 1})`, result: totals[j]! / 100 };
  });

  for (let r = 4; r <= totalRow; r++) {
    for (let c = 2; c <= lastCol; c++) ws.getCell(r, c).numFmt = MONEY;
  }
  ws.getCell(totalRow, 1).font = { name: 'Calibri', size: 11, bold: true };
}
