import { expect, test } from 'vitest';
import { bookingOptions, type AccountRow, type Mapping } from '../../src/renderer/src/import/MappingStep';

test('zwei neue Konten mit demselben Namen stehen nur einmal in der Auswahl', () => {
  const rows: AccountRow[] = [
    { key: 'TR', name: 'TR', target: { create: { name: 'Trade Republic' } } },
    { key: 'Trade Republic', name: 'Trade Republic', target: { create: { name: 'trade republic' } } },
  ];
  const mapping = { accounts: {} } as unknown as Mapping;
  const values = bookingOptions([], rows, mapping).map((o) => o.value);
  expect(values).toEqual(['', 'new:Trade Republic']);
});
