import { describe, expect, it } from 'vitest';
import { Canvas, dmy, formatCents, groupIban, makeIban, printed, renderFixture } from '../synthetic/core.ts';
import { ibanIsValid } from '@mosaix/anonymize/rules';

describe('formatCents', () => {
  it.each([
    [123456, undefined, '1.234,56'],
    [-5, undefined, '-0,05'],
    [100000000, undefined, '1.000.000,00'],
    [250, { sign: 'always' as const }, '+2,50'],
    [-250, { sign: 'always' as const }, '-2,50'],
    [0, { sign: 'always' as const }, '+0,00'],
    [1900, { suffix: '€' }, '19,00 €'],
  ])('formatCents(%i)', (cents, opts, expected) => {
    expect(formatCents(cents, opts)).toBe(expected);
  });
});

it('dmy dreht ISO-Datum', () => expect(dmy('2025-03-05')).toBe('05.03.2025'));

it('makeIban liefert gültige IBANs und groupIban Vierergruppen', () => {
  const iban = makeIban('37040044', '0532013000');
  expect(iban).toMatch(/^DE\d{2}370400440532013000$/);
  expect(ibanIsValid(iban)).toBe(true);
  expect(groupIban(iban)).toMatch(/^DE\d\d 3704 0044 0532 0130 00$/);
});

it('printed ändert nur bei balance-error den zweiten Umsatz', () => {
  expect(printed('balance-error', 1, 500)).toBe(501);
  expect(printed('balance-error', 0, 500)).toBe(500);
  expect(printed('ok', 1, 500)).toBe(500);
  expect(printed('truncated', 1, 500)).toBe(500);
});

describe('Canvas und renderFixture', () => {
  async function build(): Promise<Canvas> {
    const c = await Canvas.create();
    c.text(60, 'Kontoauszug', 14);
    c.down(20);
    c.words(60, 'Alter Saldo 01.03.2025');
    c.right(520, '+1.000,00');
    c.addPage();
    c.text(60, 'Seite zwei');
    return c;
  }
  it('liest Seiten und Layout aus dem gerenderten PDF', async () => {
    const f = await renderFixture(await build());
    expect(f.pages).toHaveLength(2);
    expect(f.layout).toContain('Kontoauszug');
    expect(f.layout).toContain('+1.000,00');
    expect(f.pages[0]!.items.map((i) => i.str)).toContain('Alter');
  });
  it('ist deterministisch (byte-gleich)', async () => {
    const a = await renderFixture(await build());
    const b = await renderFixture(await build());
    expect(Buffer.from(a.pdf).equals(Buffer.from(b.pdf))).toBe(true);
  });
  it('keepPages entfernt spätere Seiten', async () => {
    const c = await build();
    c.keepPages(1);
    expect((await renderFixture(c)).pages).toHaveLength(1);
  });
});
