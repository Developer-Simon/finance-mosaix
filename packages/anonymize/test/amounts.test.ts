import { describe, expect, it } from 'vitest';
import { computeOverrides, jitterAmount, type BalancePlan } from '../src/amounts.ts';
const key = 'cd'.repeat(32);
const ref = (line: number, cents: number) => ({ line, start: 0, cents });
const get = (o: Map<number, Map<number, number>>, line: number) => o.get(line)?.get(0);

describe('jitterAmount', () => {
  it('ist deterministisch, lässt 0 stehen und bleibt im Bereich 0,5× bis 2×', () => {
    expect(jitterAmount(0, key)).toBe(0);
    expect(jitterAmount(440000, key)).toBe(jitterAmount(440000, key));
    for (const c of [1, 99, 4480, 440000, 12345678]) {
      const j = jitterAmount(c, key);
      expect(j).toBeGreaterThanOrEqual(Math.max(1, Math.floor(c * 0.5)));
      expect(j).toBeLessThanOrEqual(Math.ceil(c * 2));
    }
  });
});

describe('computeOverrides', () => {
  const plan: BalancePlan = {
    sections: [{ account: 'Girokonto', opening: ref(1, 100000), transactions: [ref(2, -5000), ref(3, 20000)], closing: ref(4, 115000) },
               { account: 'Tagesgeld', opening: ref(5, 0), transactions: [], closing: ref(6, 0) }],
    overview: [{ account: 'Girokonto', ref: ref(7, 115000) }, { account: 'Tagesgeld', ref: ref(8, 0) }, { account: 'Depot', ref: ref(9, 30000) }],
    total: ref(10, 145000),
  };
  it('rechnet Endsaldo, Übersicht und Gesamtsaldo aus den neuen Umsätzen', () => {
    const o = computeOverrides(plan, key, new Map());
    const tx = -jitterAmount(5000, key) + jitterAmount(20000, key);
    expect(get(o, 2)).toBe(-jitterAmount(5000, key));
    expect(get(o, 4)).toBe(get(o, 1)! + tx);
    expect(get(o, 7)).toBe(get(o, 4));
    expect(get(o, 8)).toBe(0);
    expect(get(o, 9)).toBe(jitterAmount(30000, key));
    expect(get(o, 10)).toBe(get(o, 7)! + get(o, 8)! + get(o, 9)!);
  });
  it('setzt die Kette über den Speicher fort', () => {
    const chain = new Map<string, number>();
    const first = computeOverrides(plan, key, chain);
    const next: BalancePlan = { sections: [{ account: 'Girokonto', opening: ref(1, 115000), transactions: [], closing: ref(2, 115000) }], overview: [] };
    expect(get(computeOverrides(next, key, chain), 1)).toBe(get(first, 4));
  });
  it('wirft, wenn die Saldenkette des Originals nicht aufgeht', () => {
    const bad: BalancePlan = { sections: [{ account: 'Girokonto', opening: ref(1, 100000), transactions: [ref(2, -1)], closing: ref(3, 100000) }], overview: [] };
    expect(() => computeOverrides(bad, key, new Map())).toThrow('Saldenkette des Originals geht nicht auf: Girokonto');
  });
  it('wirft, wenn der Gesamtsaldo des Originals nicht aufgeht', () => {
    expect(() => computeOverrides({ ...plan, total: ref(10, 1) }, key, new Map())).toThrow('Gesamtsaldo des Originals geht nicht auf');
  });
});
