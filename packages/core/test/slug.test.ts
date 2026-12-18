import { expect, test } from 'vitest';
import { slugify } from '../src/books/slug';

test.each([
  ['Privat', 'privat'],
  ['Gemeinsam Ü', 'gemeinsam-ue'],
  ['Straße & Haus', 'strasse-haus'],
  ['../../etc', 'etc'],
  ['   ', 'buch'],
  ['日本', 'buch'],
])('slugify(%j) = %j', (input, expected) => {
  expect(slugify(input)).toBe(expected);
});
