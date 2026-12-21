import { describe, expect, it } from 'vitest';
import { formatCents } from '../synthetic/core.ts';
import { buildTradeRepublic, TR_DATA } from '../synthetic/trade-republic.ts';

describe('Trade-Republic-Fixture', () => {
  it('hat mehrere Seiten, die Köpfe wiederholen sich und der große Betrag steht drin', async () => {
    const f = await buildTradeRepublic('ok');
    expect(f.pages.length).toBeGreaterThanOrEqual(5);
    expect(f.layout).toContain('KONTOÜBERSICHT');
    expect(f.layout).toContain(formatCents(108000000, { suffix: '€' }));
    expect(f.layout.match(/ZAHLUNGSEINGANG/g)!.length).toBeGreaterThanOrEqual(4);
  });
  it('Summen: Endsaldo = Anfang + Eingang − Ausgang, in der Übersicht gedruckt', async () => {
    const f = await buildTradeRepublic('ok');
    const inSum = TR_DATA.txns.filter((t) => t.dir === 'in').reduce((a, t) => a + t.cents, 0);
    const outSum = TR_DATA.txns.filter((t) => t.dir === 'out').reduce((a, t) => a + t.cents, 0);
    expect(TR_DATA.endCents).toBe(TR_DATA.startCents + inSum - outSum);
    for (const c of [TR_DATA.startCents, inSum, outSum, TR_DATA.endCents]) {
      expect(f.layout).toContain(formatCents(c, { suffix: '€' }));
    }
  });
  it('Eingang und Ausgang unterscheiden sich nur durch die Spalte (rechte Kante)', async () => {
    const f = await buildTradeRepublic('ok');
    const items = f.pages.flatMap((p) => p.items).filter((i) => /^\d[\d.]*,\d{2} €$/.test(i.str));
    const edges = items.map((i) => i.x + i.width);
    for (const edge of [415, 470, 540]) expect(edges.some((e) => Math.abs(e - edge) <= 2)).toBe(true);
    expect(items.every((i) => !/^[+-]/.test(i.str))).toBe(true);
  });
  it('balance-error: ein Umsatz weicht um einen Cent ab, der Endsaldo nicht', async () => {
    const ok = await buildTradeRepublic('ok');
    const bad = await buildTradeRepublic('balance-error');
    const second = TR_DATA.txns[1]!;
    expect(bad.layout).toContain(formatCents(second.cents + 1, { suffix: '€' }));
    expect(bad.layout).toContain(formatCents(TR_DATA.endCents, { suffix: '€' }));
    expect(ok.layout).not.toBe(bad.layout);
  });
  it('truncated: ohne die letzten Seiten', async () => {
    const f = await buildTradeRepublic('truncated');
    expect(f.pages).toHaveLength(2);
    expect(f.layout).not.toContain('HINWEISE ZUM KONTOAUSZUG');
  });
  it('ist deterministisch', async () => {
    const a = await buildTradeRepublic('ok');
    const b = await buildTradeRepublic('ok');
    expect(Buffer.from(a.pdf).equals(Buffer.from(b.pdf))).toBe(true);
  });
});
