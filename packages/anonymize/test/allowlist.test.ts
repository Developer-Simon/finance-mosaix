import { describe, expect, test } from 'vitest';
import { loadAllow } from '../src/allowlist.ts';

describe('Allowlist', () => {
  test('keeps the column heads, headings and month names the parsers rely on', () => {
    const allow = loadAllow([]);
    for (const word of ['buchung', 'beschreibung', 'zusammenfassung', 'zahlungseingang', 'zahlungsausgang', 'typ', 'erstellt', 'wertpapiere', 'märz', 'mär', 'dez']) {
      expect(allow.has(word), word).toBe(true);
    }
  });
});
