import { expect, it } from 'vitest';
import { toLayoutText } from '../src/layout.ts';

it('ordnet Textstücke nach Zeilen (y absteigend) und Spalten (x)', () => {
  const page = { width: 595, height: 842, items: [
    { str: 'Betrag', x: 400, y: 700, fontSize: 9, width: 30 },
    { str: 'Datum', x: 50, y: 700, fontSize: 9, width: 25 },
    { str: '+3,00', x: 400, y: 688, fontSize: 9, width: 25 },
  ] };
  const lines = toLayoutText(page).split('\n');
  expect(lines[0]!.trimEnd()).toMatch(/^ {10}Datum {60,}Betrag$/);
  expect(lines[1]!.indexOf('+3,00')).toBe(lines[0]!.indexOf('Betrag'));
});
