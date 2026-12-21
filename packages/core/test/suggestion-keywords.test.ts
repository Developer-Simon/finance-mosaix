import { expect, test } from 'vitest';
import { DEFAULT_CATEGORIES } from '../src/ledger/defaults';
import { KEYWORDS, partyKey } from '../src/suggestions/keywords';
import { foldWords } from '../src/suggestions/normalize';

// Allgemeine Vorgänge sind keine Gegenpartei, ein echter Vorgangsname schon.
test('a general operation is no party', () => {
  expect(partyKey({ counterparty: null, operation: 'Lastschrift' })).toBe('');
  expect(partyKey({ counterparty: null, operation: 'Zinsen' })).toBe('ZINSEN');
  expect(partyKey({ counterparty: 'TEST000101', operation: 'Zinsen' })).toBe('');
});

// Alle Schlüsselwörter sind schon in Vergleichsform und kommen über alle Einträge nur einmal vor.
test('every keyword is already in compare form', () => {
  const words = KEYWORDS.flatMap((entry) => entry.words);
  for (const word of words) {
    expect(foldWords(word)).toBe(word);
  }
  expect(new Set(words).size).toBe(words.length);
});

// Jeder Eintrag zeigt auf mindestens eine vorhandene Unterkategorie der Standardkategorien.
test('every entry finds a default category', () => {
  const children = DEFAULT_CATEGORIES.flatMap((top) => top.children.map((child) => foldWords(child.name)));
  for (const entry of KEYWORDS) {
    expect(entry.categories.some((name) => children.includes(foldWords(name)))).toBe(true);
  }
});
