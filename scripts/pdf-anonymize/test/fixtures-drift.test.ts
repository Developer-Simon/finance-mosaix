import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allFixtures, formatItems } from '../synthetic/make-fixtures.ts';

const root = fileURLToPath(new URL('../../../packages/core/test/fixtures/statements/', import.meta.url));

describe('committete Fixtures', () => {
  it('stimmen mit den Generatoren überein (PDF, items.json, layout.txt)', async () => {
    const all = await allFixtures();
    expect(all.length).toBe(14);
    for (const { path, fixture } of all) {
      const pdf = await readFile(`${root}${path}.pdf`);
      expect(Buffer.from(fixture.pdf).equals(pdf), `${path}.pdf`).toBe(true);
      expect(await readFile(`${root}${path}.items.json`, 'utf8'), `${path}.items.json`).toBe(formatItems(fixture.pages));
      expect(await readFile(`${root}${path}.layout.txt`, 'utf8'), `${path}.layout.txt`).toBe(fixture.layout);
    }
  });
});
