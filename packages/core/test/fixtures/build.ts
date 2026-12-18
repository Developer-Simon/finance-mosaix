import ExcelJS from 'exceljs';

export type FixtureCell = string | number | { formula: string; result?: number } | null;

// Baut eine Test-Arbeitsmappe mit einem Blatt. rows[0] ist Zeile 1.
export async function buildWorkbook(
  rows: FixtureCell[][],
  name = 'Juni 2026',
  merges: string[] = [],
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(name);
  rows.forEach((row, r) => {
    row.forEach((value, c) => {
      if (value === null) return;
      const cell = ws.getCell(r + 1, c + 1);
      if (typeof value === 'object') {
        cell.value = { formula: value.formula.replace(/^=/, ''), result: value.result };
      } else {
        cell.value = value;
      }
    });
  });
  for (const range of merges) ws.mergeCells(range);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
