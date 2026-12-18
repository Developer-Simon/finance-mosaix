import { beforeAll, expect, test } from 'vitest';
import { setLocale } from '../../src/renderer/src/i18n';
import { applyMatrixEdit, matrixCell, matrixColumns, matrixColumnTotals } from '../../src/renderer/src/ledger/matrixModel';
import { cats, GEHALT, LEBENSMITTEL, lk, mkTx } from './fixtures';

beforeAll(() => setLocale('de'));

const defaults = { accountId: 1 };

test('matrixColumns lists every subcategory on the default tree', () => {
  const columns = matrixColumns(cats);
  expect(columns).toHaveLength(23);
  expect(columns[0]).toMatchObject({ title: 'Gehalt', group: 'Einnahmen' });
  expect(columns[22]).toMatchObject({ title: 'Sonstiges', group: 'Sonstiges' });
});

test('matrixCell sums the lines of one category and is empty without lines', () => {
  const tx = mkTx({ lines: [{ categoryId: LEBENSMITTEL, amountCents: -100 }, { categoryId: LEBENSMITTEL, amountCents: -250 }, { categoryId: GEHALT, amountCents: 900 }] });
  expect(matrixCell(tx, LEBENSMITTEL)).toMatchObject({ display: '-3,50' });
  expect(matrixCell(tx, GEHALT)).toMatchObject({ display: '9,00', tone: 'positive' });
  expect(matrixCell(tx, LEBENSMITTEL + 1000).display).toBe('');
});

test('matrixColumnTotals sums cents per column over all bookings', () => {
  const columns = matrixColumns(cats);
  const txs = [
    mkTx({ lines: [{ categoryId: LEBENSMITTEL, amountCents: -100 }] }),
    mkTx({ id: 2, lines: [{ categoryId: LEBENSMITTEL, amountCents: -250 }, { categoryId: GEHALT, amountCents: 900 }] }),
  ];
  const totals = matrixColumnTotals(txs, columns);
  expect(totals).toHaveLength(23);
  expect(totals[columns.findIndex((c) => c.categoryId === LEBENSMITTEL)]).toBe(-350);
  expect(totals[columns.findIndex((c) => c.categoryId === GEHALT)]).toBe(900);
});

// Regel 1: Zelle leeren
test('rule 1: clearing a cell without a line is a noop', () => {
  expect(applyMatrixEdit(mkTx({ lines: [{ categoryId: GEHALT, amountCents: 100 }] }), LEBENSMITTEL, '', lk, defaults)).toEqual({ noop: true });
  expect(applyMatrixEdit(null, LEBENSMITTEL, '', lk, defaults)).toEqual({ noop: true });
});

test('rule 1: clearing the only line deletes the booking', () => {
  const tx = mkTx({ id: 7, lines: [{ categoryId: LEBENSMITTEL, amountCents: -500 }] });
  expect(applyMatrixEdit(tx, LEBENSMITTEL, '', lk, defaults)).toEqual({ op: { type: 'delete', id: 7 } });
});

test('rule 1: clearing the remainder line of a split is an error', () => {
  const tx = mkTx({ id: 7, totalCents: -1000, lines: [{ categoryId: LEBENSMITTEL, amountCents: -400 }, { categoryId: GEHALT, amountCents: -600 }] });
  expect(applyMatrixEdit(tx, LEBENSMITTEL, '', lk, defaults)).toEqual({ error: 'ledger.error.matrixRemainder' });
});

test('rule 1: clearing a non-remainder split line removes it and keeps the other line ids', () => {
  const tx = mkTx({ id: 7, totalCents: -1000, lines: [
    { categoryId: null, amountCents: -400 }, { categoryId: LEBENSMITTEL, amountCents: -400 }, { categoryId: GEHALT, amountCents: -200 },
  ] });
  const result = applyMatrixEdit(tx, LEBENSMITTEL, '', lk, defaults);
  expect(result).toMatchObject({ op: { type: 'update', id: 7, input: { totalCents: -1000 } } });
  if (!('op' in result) || result.op.type !== 'update') throw new Error('expected update');
  expect(result.op.input.lines).toHaveLength(2);
  expect(result.op.input.lines[0]).toMatchObject({ id: 1, categoryId: null, amountCents: -400 });
});

// Regel 2: Betrag nicht parsbar
test('rule 2: unparsable amount is an error', () => {
  const tx = mkTx({ lines: [{ categoryId: LEBENSMITTEL, amountCents: -500 }] });
  expect(applyMatrixEdit(tx, LEBENSMITTEL, 'abc', lk, defaults)).toEqual({ error: 'ledger.error.amount' });
});

// Regel 3: genau eine Teilzeile
test('rule 3: the only remainder line of a split is an error', () => {
  const tx = mkTx({ id: 7, totalCents: -1000, lines: [{ categoryId: LEBENSMITTEL, amountCents: -400 }, { categoryId: GEHALT, amountCents: -600 }] });
  expect(applyMatrixEdit(tx, LEBENSMITTEL, '-50', lk, defaults)).toEqual({ error: 'ledger.error.matrixRemainder' });
});

test('rule 3: a single line gets the new amount as a full update', () => {
  const tx = mkTx({ id: 7, lines: [{ id: 5, categoryId: LEBENSMITTEL, amountCents: -500 }] });
  const result = applyMatrixEdit(tx, LEBENSMITTEL, '-12,50', lk, defaults);
  expect(result).toMatchObject({ op: { type: 'update', id: 7, input: { lines: [{ id: 5, categoryId: LEBENSMITTEL, amountCents: -1250 }] } } });
});

// Regel 4: mehrere Teilzeilen
test('rule 4: several lines in the category is an error', () => {
  const tx = mkTx({
    id: 7,
    lines: [{ categoryId: LEBENSMITTEL, amountCents: -100 }, { categoryId: LEBENSMITTEL, amountCents: -200 }, { categoryId: GEHALT, amountCents: 900 }],
  });
  expect(applyMatrixEdit(tx, LEBENSMITTEL, '-5', lk, defaults)).toEqual({ error: 'ledger.error.matrixMulti' });
});

// Regel 5: leere Kategorie-Teilzeile wird belegt
test('rule 5: the uncategorised line takes the category and amount', () => {
  const tx = mkTx({ id: 7, lines: [{ id: 5, categoryId: null, amountCents: -500 }] });
  const result = applyMatrixEdit(tx, LEBENSMITTEL, '-12,50', lk, defaults);
  expect(result).toMatchObject({ op: { type: 'update', id: 7, input: { lines: [{ id: 5, categoryId: LEBENSMITTEL, amountCents: -1250 }] } } });
});

// Regel 6: neue Teilzeile anhängen
test('rule 6: otherwise a new line without id is appended', () => {
  const tx = mkTx({ id: 7, lines: [{ id: 5, categoryId: GEHALT, amountCents: 1000 }] });
  const result = applyMatrixEdit(tx, LEBENSMITTEL, '-12,50', lk, defaults);
  if (!('op' in result) || result.op.type !== 'update') throw new Error('expected update');
  expect(result.op.input.lines).toHaveLength(2);
  expect(result.op.input.lines[0]).toMatchObject({ id: 5, categoryId: GEHALT, amountCents: 1000 });
  expect(result.op.input.lines[1]).toMatchObject({ categoryId: LEBENSMITTEL, amountCents: -1250 });
  expect(result.op.input.lines[1]?.id).toBeUndefined();
});

// Regel 7: tx null entsteht create
test('rule 7: without a booking the edit creates one with empty text', () => {
  expect(applyMatrixEdit(null, LEBENSMITTEL, '-12,50', lk, defaults)).toEqual({
    op: {
      type: 'create',
      input: {
        date: '2026-06-01',
        dateIsEstimated: false,
        accountId: 1,
        text: '',
        note: '',
        totalCents: null,
        lines: [{ categoryId: LEBENSMITTEL, amountCents: -1250, expression: null }],
      },
    },
  });
});

test('clearing a partial that would leave one line of a split is refused', () => {
  const tx = mkTx({ id: 6, totalCents: -10000, lines: [
    { id: 60, categoryId: LEBENSMITTEL, amountCents: -6000 },
    { id: 61, categoryId: GEHALT, amountCents: -4000 },
  ] });
  expect(applyMatrixEdit(tx, GEHALT, '', lk, defaults)).toEqual({ error: 'ledger.error.matrixRemainder' });
});

test('a linked partial refuses an amount change in the matrix', () => {
  const tx = mkTx({ id: 7, totalCents: -10000, lines: [
    { id: 70, categoryId: LEBENSMITTEL, amountCents: -6000 },
    { id: 71, categoryId: GEHALT, amountCents: -4000, linkedLineId: 9 },
  ] });
  expect(applyMatrixEdit(tx, GEHALT, '-5', lk, defaults)).toEqual({ error: 'ledger.error.linkedAmount' });
});
