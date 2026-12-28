import ExcelJS from 'exceljs';
import { colToLetter } from '../import/formula';
import { addCharts, type ChartSpec } from './charts';
import { depositNameColumn, MONEY, writeDepositTable } from './depositTable';
import { LABELS } from './labels';
import { euroLiteral, excelFormulaOf } from './rows';
import { writePortfolioTable } from './portfolioTable';
import type { ExportCell, ExportMonth, ExportRow, YearModel } from './types';

const FIRST_CAT_COL = 3;   // Spalte C
const FIRST_ROW = 5;       // erste Buchungszeile
const SERIES_COLORS = ['4F46E5', '0D9488', 'EC4899', 'D97706', '0EA5E9', '65A30D', '8B5CF6', 'DC2626'];

/** Spaltennummern und Zeilen eines Monatsblatts; k = Anzahl Kategorie-Spalten. */
interface MonthLayout { k: number; cash: number; acct: number; lastCat: number; last: number; marker: number; sums: number; check: number }

function layoutOf(model: YearModel, month: ExportMonth): MonthLayout {
  const k = model.columns.length;
  const last = 4 + month.rowCount;
  const marker = last + 1;
  // Kontostandkontrolle: drei Zeilen unter der Summenzeile
  return { k, cash: 3 + k, acct: 4 + k, lastCat: 2 + k, last, marker, sums: marker + 1, check: marker + 4 };
}

const quoteSheet = (name: string): string => `'${name.replace(/'/g, "''")}'`;
const quoteString = (text: string): string => `"${text.replace(/"/g, '""')}"`;
const addressOf = (col: number, row: number): string => `${colToLetter(col)}${row}`;
const catColumnOf = (col: number): number => FIRST_CAT_COL + col;

/** Arbeitsmappe eines Jahres: zwölf Monatsblätter und die Monatsübersicht. */
export async function writeYearWorkbook(model: YearModel): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.calcProperties.fullCalcOnLoad = true;
  // Die Monatsübersicht steht vorne; die Diagramme hängen deshalb am ersten Blatt.
  const charts = writeOverview(wb, model);
  // Der Kaufwert eines Monats verweist auf die Summe des Vormonatsblatts, sofern dort ein Depotblock steht.
  let previousSum: string | null = null;
  model.months.forEach((month, index) => {
    const sum = writeMonthSheet(wb, model, month, index, previousSum);
    previousSum = sum === null ? null : `${quoteSheet(month.sheetName)}!I${sum}`;
  });
  const buffer = await wb.xlsx.writeBuffer();
  return addCharts(new Uint8Array(buffer), charts);
}

/** Zeichenzahl eines Betrags im Zahlenformat, z. B. „-1.234,56 €“. */
function moneyLength(cents: number): number {
  const euros = String(Math.floor(Math.abs(cents) / 100)).length;
  return (cents < 0 ? 1 : 0) + euros + Math.floor((euros - 1) / 3) + 5;
}

/** Spaltenbreite zum längsten Inhalt, mit etwas Luft. */
const widthFor = (lengths: number[], min: number, max = 60): number =>
  Math.min(max, Math.max(min, ...lengths.map((length) => length + 2)));

/** Breiten eines Monatsblatts aus Kopfzeilen, Texten und Beträgen. */
function sizeMonthSheet(ws: ExcelJS.Worksheet, model: YearModel, month: ExportMonth): void {
  const labels = LABELS[model.language];
  const { cash, acct } = layoutOf(model, month);
  const totals = model.columns.map(() => 0);
  const amounts = model.columns.map(() => [] as number[]);
  let run = month.startCents;
  const balances = [moneyLength(run)];
  for (const row of month.rows) {
    for (const cell of row.cells) {
      amounts[cell.col]!.push(moneyLength(cell.cents));
      totals[cell.col]! += cell.cents;
      run += cell.cents;
    }
    balances.push(moneyLength(run));
  }
  balances.push(...month.balances.flatMap((b) => (b.value === null ? [] : [moneyLength(b.value.cents)])));
  balances.push(...month.deposits.map((d) => moneyLength(d.stand.cents)));
  balances.push(moneyLength(totals.reduce((sum, v) => sum + v, 0)));

  ws.getColumn(1).width = widthFor([String(month.rowCount).length], 6);
  ws.getColumn(2).width = widthFor([labels.opening.length, ...month.rows.map((r) => r.text.length)], 30);
  model.columns.forEach((col, i) => {
    const alone = col.main !== '' && model.columns.filter((c) => c.main === col.main).length === 1;
    ws.getColumn(FIRST_CAT_COL + i).width = widthFor(
      [col.sub.length, alone ? col.main.length : 0, moneyLength(totals[i]!), ...amounts[i]!], 12,
    );
  });
  ws.getColumn(cash).width = widthFor([labels.end.length, ...balances], 14);
  ws.getColumn(acct).width = widthFor([(month.openingAccount ?? '').length, ...month.rows.map((r) => r.account.length)], 16);
}

/** Schreibt ein Monatsblatt; liefert die Zeile der Depot-Summe „Wert“ oder null ohne Depotblock. */
function writeMonthSheet(wb: ExcelJS.Workbook, model: YearModel, month: ExportMonth, index: number, previousSum: string | null): number | null {
  const labels = LABELS[model.language];
  const ws = wb.addWorksheet(month.sheetName);
  const layout = layoutOf(model, month);
  const { k, cash, acct, lastCat, marker, sums } = layout;
  const cashL = colToLetter(cash);
  const lastCatL = colToLetter(lastCat);

  sizeMonthSheet(ws, model, month);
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

    // Auch leere Zellen bekommen das Format, damit Nachträge gleich als Betrag erscheinen.
    for (let c = FIRST_CAT_COL; c <= lastCat; c++) ws.getCell(r, c).numFmt = MONEY;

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
  underline(ws, sums, cash);
  const next = writeBalanceBlock(ws, model, month, layout, runCash);
  const deposits = month.deposits.length > 0 ? writeDepositTable(ws, model.language, month.deposits, { row: next, cash }) : null;
  if (month.portfolio === null) return null;
  return writePortfolioTable(ws, model.language, month.portfolio, { row: portfolioRow(layout, month, next, deposits) }, previousSum);
}

/**
 * Startzeile des Depotblocks. Liegen Kontrolle oder Festgeld so weit links, dass der Block (Spalten A bis J)
 * nicht passt, beginnt er zwei Zeilen unter dem letzten Block; sonst in der Zeile der Kontrolle.
 * `next` ist die Zeile nach der Kontrolle, `deposits` die nächste freie Zeile nach dem Festgeld.
 */
function portfolioRow(layout: MonthLayout, month: ExportMonth, next: number, deposits: number | null): number {
  const lefts: number[] = [];
  if (month.balances.length > 0) lefts.push(layout.cash - 2);
  if (deposits !== null) lefts.push(depositNameColumn(layout.cash));
  if (lefts.length === 0 || Math.min(...lefts) >= 12) return layout.check;
  return deposits ?? next;
}

/**
 * Kontostandkontrolle unter der Bilanz: je erwartetem Bankkonto eine Zeile, eine Leerzeile, dann Summe
 * und Diff. Die Diff-Zeile bleibt leer, solange ein Stand fehlt. Ohne Bankkonto kein Block.
 */
function writeBalanceBlock(ws: ExcelJS.Worksheet, model: YearModel, month: ExportMonth, layout: MonthLayout, lastCash: number): number {
  if (month.balances.length === 0) return layout.check;
  const labels = LABELS[model.language];
  const { cash, acct, check, last } = layout;
  const nameCol = cash - 2;
  const cashL = colToLetter(cash);
  const first = check + 1;
  const lastRow = check + month.balances.length;
  const sum = lastRow + 2;

  ws.mergeCells(check, nameCol, check, cash);
  ws.getCell(check, nameCol).value = labels.balanceCheck;
  ws.getCell(check, nameCol).font = { name: 'Calibri', size: 11, bold: true };

  let total = 0;
  month.balances.forEach((balance, idx) => {
    const r = first + idx;
    ws.getCell(r, nameCol).value = balance.name;
    if (balance.value === null) return;
    total += balance.value.cents;
    const result = balance.value.cents / 100;
    ws.getCell(r, cash).value = balance.value.expression === null
      ? result
      : { formula: excelFormulaOf(balance.value.expression), result };
    ws.getCell(r, cash).numFmt = MONEY;
  });

  ws.getCell(sum, cash - 1).value = labels.sum;
  ws.getCell(sum, cash).value = { formula: `SUM(${cashL}${first}:${cashL}${lastRow})`, result: total / 100 };
  ws.getCell(sum, cash).numFmt = MONEY;

  const complete = month.balances.every((balance) => balance.value !== null);
  ws.getCell(sum, acct).value = labels.diff;
  ws.getCell(sum + 1, acct).value = {
    formula: `IF(COUNT(${cashL}${first}:${cashL}${lastRow})<${month.balances.length},"",${cashL}${last}-${cashL}${sum})`,
    result: complete ? (lastCash - total) / 100 : '',
  };
  ws.getCell(sum + 1, acct).numFmt = MONEY;
  return sum + 3;   // zwei Zeilen unter der Diff-Zeile
}

/** Trennstrich über einer Summenzeile. */
function underline(ws: ExcelJS.Worksheet, row: number, lastCol: number): void {
  for (let c = 1; c <= lastCol; c++) {
    const cell = ws.getCell(row, c);
    cell.border = { ...cell.border, top: { style: 'thin' } };
    cell.font = { name: 'Calibri', size: 11, bold: true };
  }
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
function writeOverview(wb: ExcelJS.Workbook, model: YearModel): ChartSpec[] {
  const labels = LABELS[model.language];
  const ws = wb.addWorksheet(labels.overview);
  const accountCol = (j: number): number => 6 + j;
  const balanceCol = (j: number): number => 6 + model.accounts.length + j;
  const lastCol = 5 + 2 * model.accounts.length;

  ws.getCell(1, 1).value = `${labels.overview} ${model.year}`;
  ws.getCell(1, 1).font = { name: 'Calibri', size: 11, bold: true };

  const headers = [
    labels.month, labels.start, labels.change, labels.endValue, labels.perExcel,
    ...model.accounts.map((n) => `Δ ${n}`),
    ...model.accounts.map((n) => `${labels.balance} ${n}`),
  ];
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
  // Stand je Konto am Monatsende, fortlaufend ab Jahresbeginn
  const balances = model.accounts.map((_, j) => [] as number[]);
  const running = [...model.accountStarts];

  model.months.forEach((m, i) => {
    const r = 4 + i;
    const sheet = quoteSheet(m.sheetName);
    const { cash, acct, lastCat, last, sums } = layoutOf(model, m);
    const acctL = colToLetter(acct);
    const lastCatL = colToLetter(lastCat);

    ws.getCell(r, 1).value = m.sheetName;
    const jumpPart = m.jumpCents === 0 ? '' : `+${euroLiteral(m.jumpCents)}`;
    ws.getCell(r, 2).value = i === 0 ? m.startCents / 100 : { formula: `D${r - 1}${jumpPart}`, result: m.startCents / 100 };
    ws.getCell(r, 3).value = { formula: `${sheet}!${colToLetter(cash)}${sums}`, result: m.changeCents / 100 };
    ws.getCell(r, 4).value = { formula: `B${r}+C${r}`, result: (m.startCents + m.changeCents) / 100 };
    if (m.storedStartCents !== null) ws.getCell(r, 5).value = m.storedStartCents / 100;

    model.accounts.forEach((name, j) => {
      const change = m.accountChanges[j] ?? 0;
      const jump = m.accountJumps[j] ?? 0;
      ws.getCell(r, accountCol(j)).value = {
        formula: `SUMPRODUCT((${sheet}!$${acctL}$${FIRST_ROW}:$${acctL}$${last}=${quoteString(name)})*${sheet}!$C$${FIRST_ROW}:$${lastCatL}$${last})`,
        result: change / 100,
      };
      totals[j] = (totals[j] ?? 0) + change;
      running[j] = running[j]! + jump + change;
      balances[j]!.push(running[j]!);
      const before = i === 0 ? euroLiteral(model.accountStarts[j]!) : `${colToLetter(balanceCol(j))}${r - 1}`;
      const jumpPart = jump === 0 ? '' : `+${euroLiteral(jump)}`;
      ws.getCell(r, balanceCol(j)).value = {
        formula: `${before}${jumpPart}+${colToLetter(accountCol(j))}${r}`,
        result: running[j]! / 100,
      };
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
  underline(ws, totalRow, lastCol);

  const amounts = model.months.flatMap((m) => [
    m.startCents, m.jumpCents, m.changeCents, m.startCents + m.changeCents, m.storedStartCents ?? 0, ...m.accountChanges, ...m.accountJumps,
  ]);
  const amountWidth = widthFor([...amounts, totalChange, ...totals, ...balances.flat()].map(moneyLength), 14);
  ws.getColumn(1).width = widthFor(model.months.map((m) => m.sheetName.length), 18);
  headers.slice(1).forEach((text, i) => {
    ws.getColumn(i + 2).width = Math.max(amountWidth, widthFor([text.length], 14));
  });

  const sheet = quoteSheet(labels.overview);
  const categories = model.months.map((m) => m.sheetName);
  const range = (letter: string) => `${sheet}!$${letter}$4:$${letter}$${totalRow - 1}`;
  const chart = { categoryRef: range('A'), categories };
  const euros = (values: number[]) => values.map((v) => v / 100);
  const endLines = [
    { name: labels.overall, valueRef: range('D'), values: euros(model.months.map((m) => m.startCents + m.changeCents)) },
    ...model.accounts.map((name, j) => ({ name, valueRef: range(colToLetter(balanceCol(j))), values: euros(balances[j]!) })),
  ];
  return [
    {
      ...chart, type: 'line', title: labels.endValue, fromRow: totalRow + 1, toRow: totalRow + 21, toCol: lastCol,
      series: endLines.map((line, i) => ({ ...line, color: SERIES_COLORS[i % SERIES_COLORS.length]! })),
    },
    {
      ...chart, type: 'bar', title: labels.change, fromRow: totalRow + 22, toRow: totalRow + 38, toCol: 5,
      series: [{ name: labels.change, valueRef: range('C'), values: euros(model.months.map((m) => m.changeCents)), color: '0D9488' }],
    },
  ];
}
