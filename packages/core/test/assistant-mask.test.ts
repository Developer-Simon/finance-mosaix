import { expect, test } from 'vitest';
import { maskText } from '../src/assistant/mask';

test.each([
  ['Miete DE89370400440532013000 Maerz', 'Miete ••• Maerz'],
  ['miete de89 3704 0044 0532 0130 00 maerz', 'miete ••• maerz'],
  ['An NL91ABNA0417164300', 'An •••'],
  ['Karte 4111 1111 1111 1111 Kino', 'Karte ••• Kino'],
  ['Karte 4111-1111-1111-1111', 'Karte •••'],
  ['Mandat DE98ZZZ09999999999', 'Mandat DE98ZZZ•••'],
  ['Ref 12345678', 'Ref •••'],
  ['Ref 1234567', 'Ref 1234567'],
  ['Gehalt 12.03.2025', 'Gehalt 12.03.2025'],
  ['Abo 2025-03-12', 'Abo 2025-03-12'],
  ['REWE 4711', 'REWE 4711'],
  ['', ''],
])('%s', (input, expected) => expect(maskText(input)).toBe(expected));
