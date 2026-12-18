import { expect, test } from 'vitest';
import { slugify } from '../src/books/slug';

test.each([
  ['Privat', 'privat'],
  ['Gemeinsam Ü', 'gemeinsam-ue'],
  ['Straße & Haus', 'strasse-haus'],
  ['../../etc', 'etc'],
  ['   ', 'book'],
  ['日本', 'book'],
])('slugify(%j) = %j', (input, expected) => {
  expect(slugify(input)).toBe(expected);
});
