import { describe, expect, test } from 'vitest';
import { buildCashFlow } from '../src/analytics/cashflow';
import type { BreakdownGroup, CashFlow } from '../src/analytics/types';

function expectBalanced(flow: CashFlow) {
  const groupSum = flow.groups.reduce((sum, g) => sum + g.cents, 0);
  expect(flow.incomeCents + flow.reservesCents).toBe(groupSum + flow.investedCents + flow.keptCents);
  for (const value of [flow.incomeCents, flow.reservesCents, flow.investedCents, flow.keptCents]) {
    expect(value).toBeGreaterThanOrEqual(0);
  }
  for (const group of flow.groups) {
    expect(group.cents).toBeGreaterThan(0);
    if (group.children.length > 0) {
      expect(group.children.reduce((sum, c) => sum + c.cents, 0)).toBe(group.cents);
    }
  }
}

const wohnen: BreakdownGroup = {
  categoryId: 1, name: 'Wohnen', cents: 112000,
  children: [
    { categoryId: 11, name: 'Miete', cents: 70000 },
    { categoryId: 12, name: 'Strom', cents: 42000 },
  ],
};
const mobilitaet: BreakdownGroup = { categoryId: 2, name: 'Mobilität', cents: 38000, children: [] };

describe('buildCashFlow', () => {
  test('normal case: invested and kept', () => {
    const flow = buildCashFlow({ incomeCents: 385000, expenseCents: 150000, investedCents: 22000 }, [wohnen, mobilitaet]);
    expect(flow.reservesCents).toBe(0);
    expect(flow.investedCents).toBe(22000);
    expect(flow.keptCents).toBe(385000 - 150000 - 22000);
    expectBalanced(flow);
  });

  test('deficit is covered by reserves', () => {
    const flow = buildCashFlow({ incomeCents: 100000, expenseCents: 130000, investedCents: 0 }, [
      { categoryId: 3, name: 'Alles', cents: 130000, children: [] },
    ]);
    expect(flow.reservesCents).toBe(30000);
    expect(flow.keptCents).toBe(0);
    expectBalanced(flow);
  });

  test('net sale of investments adds to sources', () => {
    const flow = buildCashFlow({ incomeCents: 100000, expenseCents: 60000, investedCents: -25000 }, [
      { categoryId: 3, name: 'Alles', cents: 60000, children: [] },
    ]);
    expect(flow.reservesCents).toBe(25000);
    expect(flow.investedCents).toBe(0);
    expect(flow.keptCents).toBe(65000);
    expectBalanced(flow);
  });

  test('refunds reduce a group and drop it when it is no longer positive', () => {
    const flow = buildCashFlow({ incomeCents: 10000, expenseCents: 0, investedCents: 0 }, [
      { categoryId: 4, name: 'Lebensmittel', cents: -500, children: [] },
      { categoryId: 5, name: 'Haushalt', cents: 2500, children: [
        { categoryId: 51, name: 'Putzmittel', cents: 3000 },
        { categoryId: 52, name: 'Erstattung', cents: -500 },
      ] },
    ]);
    expect(flow.groups.map((g) => g.name)).toEqual(['Haushalt']);
    expect(flow.groups[0]?.cents).toBe(3000);
    expectBalanced(flow);
  });

  test('negative income is treated as zero', () => {
    const flow = buildCashFlow({ incomeCents: -200, expenseCents: 0, investedCents: 0 }, [mobilitaet]);
    expect(flow.incomeCents).toBe(0);
    expectBalanced(flow);
  });

  test('group order is preserved', () => {
    const flow = buildCashFlow({ incomeCents: 500000, expenseCents: 150000, investedCents: 0 }, [mobilitaet, wohnen]);
    expect(flow.groups.map((g) => g.name)).toEqual(['Mobilität', 'Wohnen']);
  });
});
