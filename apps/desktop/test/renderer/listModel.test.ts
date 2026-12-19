import { beforeAll, expect, test } from 'vitest';
import { setLocale } from '../../src/renderer/src/i18n';
import { applyListEdit, listCell, parseDateInput, resolveCategory } from '../../src/renderer/src/ledger/listModel';
import { cats, LEBENSMITTEL, lk, mkTx, SONSTIGES_CHILD } from './fixtures';

beforeAll(() => setLocale('de'));

test('displays cells', () => {
  const tx = mkTx({ date: '2026-06-03', dateIsEstimated: true, lines: [{ categoryId: LEBENSMITTEL, amountCents: -64500, expression: '=-145-500' }] });
  expect(listCell(tx, 'date', lk)).toMatchObject({ display: '≈ 03.06.', raw: '03.06.2026', tone: 'muted' });
  expect(listCell(tx, 'category', lk)).toMatchObject({ display: 'Wohnen & Leben / Lebensmittel', tone: 'normal' });
  expect(listCell(tx, 'amount', lk)).toMatchObject({ display: '-645,00', raw: '=-145-500' });
  const split = mkTx({ totalCents: -1000, lines: [{ categoryId: null, amountCents: -400 }, { categoryId: LEBENSMITTEL, amountCents: -600 }] });
  expect(listCell(split, 'category', lk).display).toBe('Aufgeteilt (2)');
  expect(listCell(mkTx({ lines: [{ categoryId: null, amountCents: 5 }] }), 'category', lk).tone).toBe('warning');
});

test.each([
  ['3.6.', '2026-06-03'], ['03.06.', '2026-06-03'], ['31.12.25', '2025-12-31'], ['01.07.2026', '2026-07-01'],
  ['2026-06-30', '2026-06-30'], ['31.06.', null], ['heute', null],
])('parseDateInput(%j) = %j', (raw, iso) => {
  expect(parseDateInput(raw, '2026-06')).toBe(iso);
});

test('category cell carries a pill', () => {
  const versicherung = cats[1]!.children[0]!.id;
  expect(listCell(mkTx({ lines: [{ categoryId: versicherung, amountCents: -100 }] }), 'category', lk).pill)
    .toEqual({ kind: 'category', colorVar: '--c2' });
  expect(listCell(mkTx({ lines: [{ categoryId: null, amountCents: -100 }] }), 'category', lk).pill)
    .toEqual({ kind: 'missing', colorVar: null });
  const split = mkTx({ totalCents: -1000, lines: [{ categoryId: null, amountCents: -400 }, { categoryId: LEBENSMITTEL, amountCents: -600 }] });
  expect(listCell(split, 'category', lk).pill).toEqual({ kind: 'split', colorVar: null });
});

test('resolves categories by path or unique child name', () => {
  expect(resolveCategory('lebensmittel', cats)).toBe(LEBENSMITTEL);
  expect(resolveCategory('Wohnen & Leben / Lebensmittel', cats)).toBe(LEBENSMITTEL);
  expect(resolveCategory('Sonstiges', cats)).toBe(SONSTIGES_CHILD);   // eindeutig, weil Hauptkategorien mit Kindern nicht zählen
  expect(resolveCategory('', cats)).toBeNull();
  expect(resolveCategory('Gibtsnicht', cats)).toBeUndefined();
});

test('edits produce ops or errors', () => {
  const tx = mkTx({ id: 7, lines: [{ id: 70, categoryId: null, amountCents: -100 }] });
  expect(applyListEdit(tx, 'amount', '=-145-500', lk, { accountId: 1 })).toEqual({ op: { type: 'update', id: 7, input: expect.objectContaining({ lines: [{ id: 70, categoryId: null, expression: '=-145-500', amountCents: undefined, linkedLineId: null }] }) } });
  expect(applyListEdit(tx, 'amount', '12,3,4', lk, { accountId: 1 })).toEqual({ error: 'ledger.error.amount' });
  expect(applyListEdit(tx, 'category', 'Lebensmittel', lk, { accountId: 1 })).toMatchObject({ op: { input: { lines: [{ id: 70, categoryId: LEBENSMITTEL }] } } });
  expect(applyListEdit(tx, 'account', 'giro', lk, { accountId: 1 })).toMatchObject({ op: { input: { accountId: 2 } } });
  expect(applyListEdit(tx, 'date', '31.06.', lk, { accountId: 1 })).toEqual({ error: 'ledger.error.date' });
  expect(applyListEdit(null, 'text', 'Bäcker', lk, { accountId: 2 })).toEqual({ op: { type: 'create', input: expect.objectContaining({ text: 'Bäcker', accountId: 2, lines: [{ categoryId: null, amountCents: 0 }] }) } });
  expect(applyListEdit(null, 'amount', '', lk, { accountId: 1 })).toEqual({ noop: true });
});

test.each(['text', 'category', 'account'] as const)('leere Eingabe in der Anhängezeile ist noop (%s)', (col) => {
  expect(applyListEdit(null, col, '  ', lk, { accountId: 1 })).toEqual({ noop: true });
});

test('leeres Datum in der Anhängezeile bleibt ein Fehler', () => {
  expect(applyListEdit(null, 'date', '', lk, { accountId: 1 })).toEqual({ error: 'ledger.error.date' });
});

test('a booking with several lines refuses an amount change and shows the split label', () => {
  const tx = mkTx({ id: 3, totalCents: null, lines: [
    { id: 30, categoryId: LEBENSMITTEL, amountCents: -10000 },
    { id: 31, categoryId: SONSTIGES_CHILD, amountCents: -4000 },
  ] });
  expect(applyListEdit(tx, 'amount', '-200', lk, { accountId: 1 })).toEqual({ error: 'ledger.error.splitAmount' });
  expect(listCell(tx, 'category', lk)).toMatchObject({ display: 'Aufgeteilt (2)' });
});

test('text longer than 200 characters is refused before the server sees it', () => {
  const tx = mkTx({ id: 4 });
  expect(applyListEdit(tx, 'text', 'a'.repeat(201), lk, { accountId: 1 })).toEqual({ error: 'ledger.error.textTooLong' });
  expect(applyListEdit(tx, 'text', 'a'.repeat(200), lk, { accountId: 1 })).toMatchObject({ op: { type: 'update' } });
});

test('a linked line refuses an amount change', () => {
  const tx = mkTx({ id: 5, lines: [{ id: 50, categoryId: LEBENSMITTEL, amountCents: -500, linkedLineId: 9 }] });
  expect(applyListEdit(tx, 'amount', '-7', lk, { accountId: 1 })).toEqual({ error: 'ledger.error.linkedAmount' });
});
