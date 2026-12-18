import { expect, test } from 'vitest';
import { normalizeLabel, parseSheetMonth, parseWorkbook } from '../src/import';
import { buildWorkbook } from './fixtures/build';

const HEAD_MAIN = [null, null, 'Wohnen', 'Wohnen', 'Hobby', null];
const HEAD = ['Nr.', 'Bezeichnung', 'Lebensmittel', 'Kosten', 'Abos', 'Cash'];
const END = [null, null, null, null, null, 'Bilanz:'];

test.each([['Juni 2026', '2026-06'], ['June 2026', '2026-06'], ['Mär 2025', '2025-03'], ['Maerz-2025', '2025-03'], ['dez_2024', '2024-12'], ['Vorlage', null], ['Juni', null]])(
  'parseSheetMonth(%j) = %j', (name, month) => { expect(parseSheetMonth(name)).toBe(month); });

test('normalizeLabel trims, strips quotes and collapses spaces', () => {
  expect(normalizeLabel('"Darlehn"')).toBe('Darlehn');
  expect(normalizeLabel('„Darlehn“')).toBe('Darlehn');
  expect(normalizeLabel('  a   b ')).toBe('a b');
});

test('rows without or with duplicate numbers get negative keys and issues', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN, HEAD,
    [null, 'ohne Nr', 5],
    [3, 'B', 1],
    [3, 'C', 2],
    END,
  ]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(s.rows.map((r) => r.excelNr)).toEqual([-3, 3, -5]);
  expect(s.issues).toEqual([
    { code: 'missing_nr', sheetRow: 3, col: 1 },
    { code: 'duplicate_nr', sheetRow: 5, col: 1 },
  ]);
});

test('text numbers are accepted with a warning, garbage is reported', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN, HEAD,
    [1, 'A', '12,50'],
    [2, 'B', 'abc'],
    END,
  ]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(row(s, 1).cells).toEqual([{ col: 3, cents: 1250, kind: 'value', expression: null, linkTo: null, warning: 'text_number' }]);
  expect(row(s, 2).cells).toEqual([]);
  expect(s.issues).toEqual([
    { code: 'text_number', sheetRow: 3, col: 3 },
    { code: 'not_a_number', sheetRow: 4, col: 3 },
  ]);
});

test('unsupported formulas use the cached value or fail without it', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN, HEAD,
    [1, 'A', { formula: "'Mai 2026'!C5", result: -5 }],
    [2, 'B', { formula: "'Mai 2026'!C5" }],
    END,
  ]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(row(s, 1).cells).toEqual([{ col: 3, cents: -500, kind: 'value', expression: null, linkTo: null, warning: 'formula_cached' }]);
  expect(s.rows.map((r) => r.excelNr)).toEqual([1]);
  expect(s.issues).toEqual([
    { code: 'formula_cached', sheetRow: 3, col: 3 },
    { code: 'formula_no_value', sheetRow: 4, col: 3 },
  ]);
});

test('positive cross-row references are flattened, chains too', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN, HEAD,
    [1, 'A', 5],
    [2, 'B', { formula: 'C3', result: 5 }],
    [3, 'C', null, { formula: '-C6', result: 5 }],
    [4, 'D', { formula: '-D6', result: -5 }, 5],
    END,
  ]);
  const s = (await parseWorkbook(data)).sheets[0]!;
  expect(row(s, 2).cells).toEqual([{ col: 3, cents: 500, kind: 'flattened', expression: null, linkTo: null, warning: 'formula_flattened' }]);
  expect(row(s, 3).cells).toEqual([{ col: 4, cents: 500, kind: 'flattened', expression: null, linkTo: null, warning: 'link_chain' }]);
  expect(row(s, 4)).toMatchObject({ totalCents: 0, remainderCol: 3 });
  expect(row(s, 4).cells[0]).toMatchObject({ col: 3, cents: -500, kind: 'value' });
  expect(s.issues).toEqual([
    { code: 'formula_flattened', sheetRow: 4, col: 3 },
    { code: 'link_chain', sheetRow: 5, col: 4 },
  ]);
});

test('two remainder candidates in one row are ambiguous', async () => {
  const data = await buildWorkbook([
    HEAD_MAIN, HEAD,
    [1, 'A', { formula: '-D3', result: -3 }, 3, { formula: '-D3', result: -3 }],
    END,
  ]);
  const sheet = (await parseWorkbook(data)).sheets[0]!;
  const row1 = sheet.rows[0]!;
  expect(row1).toMatchObject({ totalCents: null, remainderCol: null });
  expect(sheet.issues).toEqual([
    { code: 'split_ambiguous', sheetRow: 3, col: 3 },
    { code: 'split_ambiguous', sheetRow: 3, col: 5 },
  ]);
  expect(row1.cells.map((c) => [c.col, c.kind, c.warning])).toEqual([
    [3, 'flattened', 'split_ambiguous'],
    [4, 'value', null],
    [5, 'flattened', 'split_ambiguous'],
  ]);
});

test('sheets without header are skipped, missing end marker is reported, unknown month is null', async () => {
  const overview = await buildWorkbook([['Thema', 'Wert'], ['Summe', 5]], 'Übersicht');
  const wbOverview = await parseWorkbook(overview);
  expect(wbOverview.sheets).toEqual([]);
  expect(wbOverview.skipped).toEqual([{ name: 'Übersicht', reason: 'no_ledger' }]);

  const template = await buildWorkbook([HEAD_MAIN, HEAD, [1, 'A', 5], END], 'Vorlage');
  expect((await parseWorkbook(template)).sheets[0]!.month).toBeNull();

  const noEnd = await buildWorkbook([HEAD_MAIN, HEAD, [1, 'A', 5]]);
  expect((await parseWorkbook(noEnd)).sheets[0]!.issues).toEqual([{ code: 'no_end_marker', sheetRow: null, col: null }]);
});

test('rejects files that are not xlsx', async () => {
  await expect(parseWorkbook(new TextEncoder().encode('kein excel'))).rejects.toMatchObject({ code: 'invalid_file' });
});

const row = (s: { rows: { excelNr: number; cells: unknown[] }[] }, nr: number) => s.rows.find((r) => r.excelNr === nr)!;

test('large sheets parse in reasonable time (ExcelJS columnCount is not re-read per row)', async () => {
  const rows: (string | number | null)[][] = [[null, null, 'Wohnen'], ['Nr.', 'Bezeichnung', 'Miete', 'Cash']];
  for (let i = 1; i <= 30000; i++) rows.push([i, `Buchung ${i}`, -i, null]);
  rows.push([null, null, null, 'Bilanz:']);
  const started = Date.now();
  const wb = await parseWorkbook(await buildWorkbook(rows));
  expect(wb.sheets[0]!.rows).toHaveLength(30000);
  expect(Date.now() - started).toBeLessThan(10000);
}, 120000);
