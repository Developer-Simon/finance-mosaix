import { describe, expect, test } from 'vitest';
import { creditsOf, interestOf, isDue, maturityOf, standAt, standBefore } from '../src/deposits/calc';
import type { DepositData, DepositStand, DepositTerms } from '../src/deposits/types';

/** 100 € im Monat ab März, 1,2 % im Jahr: je Monat 0,1 % auf das Guthaben. */
const PLAN: DepositTerms = {
  principalCents: 0, rateMilli: 1200, start: '2026-03-01', months: 24, mode: 'compound',
  saving: { cents: 10_000, everyMonths: 1 },
};

const data = (terms: DepositTerms, stands: DepositStand[] = []): DepositData =>
  ({ deposit: { id: 1, name: 'Bausparer', terms, closedOn: null, sortOrder: 0 }, stands, links: [] });

describe('Sparplan', () => {
  test('Zinsen kommen zum Jahresende auf das jeweilige Guthaben, zuletzt zur Fälligkeit', () => {
    // 2026: zehn Monate mit 100 … 1000 € Guthaben = 5.500 Monatseuro, davon 0,1 %.
    expect(creditsOf(PLAN)).toEqual([
      { date: '2026-12-31', cents: 550 },
      { date: '2027-12-31', cents: 1_987 },
      { date: '2028-03-01', cents: 475 },
    ]);
  });

  test('der Stand wächst mit jeder Rate und mit den Gutschriften', () => {
    expect(standAt(data(PLAN), '2026-02').cents).toBe(0);
    expect(standAt(data(PLAN), '2026-03').cents).toBe(10_000);
    expect(standAt(data(PLAN), '2026-12').cents).toBe(100_550);
    expect(standAt(data(PLAN), '2027-01').cents).toBe(110_550);
  });

  test('ab der Fälligkeit kommt keine Rate mehr dazu', () => {
    expect(standAt(data(PLAN), '2028-06').cents).toBe(standAt(data(PLAN), '2028-03').cents);
    expect(maturityOf(PLAN)).toBe('2028-03-01');
  });

  test('ein echter Stand ersetzt die Rechnung, danach zählen nur spätere Raten', () => {
    const real: DepositStand = { month: '2026-05', value: { cents: 50_000, expression: null }, source: 'manual', excel: null };
    expect(standAt(data(PLAN, [real]), '2026-05').cents).toBe(50_000);
    expect(standAt(data(PLAN, [real]), '2026-06').cents).toBe(60_000);
  });

  test('Startkapital und vierteljährliche Raten', () => {
    const terms: DepositTerms = { ...PLAN, principalCents: 100_000, saving: { cents: 30_000, everyMonths: 3 } };
    expect(standAt(data(terms), '2026-03').cents).toBe(130_000);
    expect(standAt(data(terms), '2026-05').cents).toBe(130_000);
    expect(standAt(data(terms), '2026-06').cents).toBe(160_000);
  });

  test('eine als Zinsen eingeordnete Differenz zählt ohne die Rate des Monats', () => {
    const real: DepositStand = { month: '2026-05', value: { cents: 30_250, expression: null }, source: 'manual', excel: null, kind: 'interest' };
    expect(interestOf(data(PLAN, [real]), '2026-05-31')).toContainEqual({ month: '2026-05', cents: 250, received: true });
  });

  test('ohne Ende: kein Fälligkeitstag, nie fällig, Raten laufen weiter', () => {
    const open: DepositTerms = { ...PLAN, months: 0 };
    expect(maturityOf(open)).toBeNull();
    expect(isDue(data(open), '2060-01-01')).toBe(false);
    expect(standAt(data(open), '2030-02').cents).toBeGreaterThan(480_000);
    expect(standBefore(data(open), '2026-04-15')).toBe(20_000);
    expect(creditsOf(open)[0]).toEqual({ date: '2026-12-31', cents: 550 });
  });
});
