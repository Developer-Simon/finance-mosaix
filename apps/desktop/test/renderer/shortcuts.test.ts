import { expect, test } from 'vitest';
import { currentMonth, shiftMonth, shortcutFor } from '../../src/renderer/src/ledger/shortcuts';

test.each([
  [{ key: 'z', ctrlKey: true }, 'other', 'undo'],
  [{ key: 'Z', ctrlKey: true, shiftKey: true }, 'other', 'redo'],
  [{ key: 'y', ctrlKey: true }, 'other', 'redo'],
  [{ key: 'y', metaKey: true }, 'mac', null],
  [{ key: 'z', metaKey: true }, 'mac', 'undo'],
  [{ key: 'z', ctrlKey: true }, 'mac', null],
  [{ key: 'PageUp', ctrlKey: true }, 'other', 'prevMonth'],
  [{ key: 'PageDown', metaKey: true }, 'mac', 'nextMonth'],
  [{ key: 'A', ctrlKey: true, shiftKey: true }, 'other', 'split'],
  [{ key: 'z', ctrlKey: true, altKey: true }, 'other', null],
  [{ key: 'ArrowLeft', altKey: true }, 'other', 'prevMonth'],
  [{ key: 'ArrowRight', altKey: true }, 'mac', 'nextMonth'],
  [{ key: 'ArrowRight', altKey: true, ctrlKey: true }, 'other', null],
  [{ key: 'ArrowLeft', altKey: true, shiftKey: true }, 'other', null],
])('%o on %s → %s', (e, platform, action) => {
  expect(shortcutFor({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...e }, platform as 'mac' | 'other')).toBe(action);
});

test('shiftMonth crosses years', () => {
  expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  expect(currentMonth(new Date(2026, 11, 18))).toBe('2026-12');
});
