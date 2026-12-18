import { expect, test } from 'vitest';
import { normalizeLabel, parseSheetMonth } from '../src/import/sheet';

test.each([['Juni 2026', '2026-06'], ['June 2026', '2026-06'], ['Mär 2025', '2025-03'], ['Maerz-2025', '2025-03'], ['dez_2024', '2024-12'], ['Vorlage', null], ['Juni', null]])(
  'parseSheetMonth(%j) = %j', (name, month) => { expect(parseSheetMonth(name)).toBe(month); });

test('normalizeLabel trims, strips quotes and collapses spaces', () => {
  expect(normalizeLabel('"Darlehn"')).toBe('Darlehn');
  expect(normalizeLabel('„Darlehn“')).toBe('Darlehn');
  expect(normalizeLabel('  a   b ')).toBe('a b');
});
