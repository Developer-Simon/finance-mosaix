import { describe, expect, it } from 'vitest';
import { formatCents } from '../synthetic/core.ts';
import { buildScalable, SCALABLE_BROKER, SCALABLE_TAGESGELD } from '../synthetic/scalable.ts';

const kinds = [['broker', SCALABLE_BROKER], ['tagesgeld', SCALABLE_TAGESGELD]] as const;

describe.each(kinds)('Scalable %s', (kind, data) => {
  it('Endsaldo = Anfang + Umsätze, im PDF auf Seite 1 und 2', async () => {
    const f = await buildScalable(kind, 'ok');
    expect(data.closingCents).toBe(data.openingCents + data.txns.reduce((a, t) => a + t.cents, 0));
    const closing = formatCents(data.closingCents, { suffix: 'EUR' });
    expect(f.pages).toHaveLength(2);
    expect(f.layout.split('\f')[0]).toContain(closing);
    expect(f.layout.split('\f')[1]).toContain(closing);
  });
  it('enthält den Einzahlungsbetrag je Typ (Tagesgeld: Spaltenüberlauf ≥ 100.000,00)', async () => {
    const f = await buildScalable(kind, 'ok');
    expect(f.layout).toContain(kind === 'broker' ? '+7.200,00 EUR' : '+1.500.000,00 EUR');
  });
  it('balance-error', async () => {
    const f = await buildScalable(kind, 'balance-error');
    expect(f.layout).toContain(formatCents(data.txns[1]!.cents + 1, { sign: 'always', suffix: 'EUR' }));
  });
  it('truncated: nur Seite 1', async () => {
    const f = await buildScalable(kind, 'truncated');
    expect(f.pages).toHaveLength(1);
  });
  it('ist deterministisch', async () => {
    const a = await buildScalable(kind, 'ok');
    const b = await buildScalable(kind, 'ok');
    expect(Buffer.from(a.pdf).equals(Buffer.from(b.pdf))).toBe(true);
  });
});

it('Beschriftung vor der IBAN: Verrechnungskonto beim Broker, Tagesgeld beim Tagesgeld', async () => {
  const broker = await buildScalable('broker', 'ok');
  const tagesgeld = await buildScalable('tagesgeld', 'ok');
  const ibanLine = (layout: string, label: string, iban: string) =>
    layout.split('\n').find((l) => l.trimStart().startsWith(label) && l.includes(iban));
  expect(ibanLine(broker.layout, 'Verrechnungskonto', SCALABLE_BROKER.iban.replace(/\s/g, ''))).toBeDefined();
  expect(ibanLine(tagesgeld.layout, 'Tagesgeld', SCALABLE_TAGESGELD.iban.replace(/\s/g, ''))).toBeDefined();
  expect(SCALABLE_BROKER.label).toBe('Verrechnungskonto');
  expect(SCALABLE_TAGESGELD.label).toBe('Tagesgeld');
});

it('Tagesgeld: Valuta liegt vor der Buchung', () => {
  expect(SCALABLE_TAGESGELD.txns.every((t) => t.value < t.booked)).toBe(true);
});
