import { describe, expect, test } from 'vitest';
import { combineBlock, combineParts, joinNotes, mainPart, sumTerms } from '../src/ledger/combine';
import type { CombinePart } from '../src/ledger/combine';

/** Baut einen Teil mit einer Teilzeile pro Angabe. */
function part(overrides: Partial<CombinePart> & { categoryId?: number | null; amountCents?: number } = {}): CombinePart {
  const { categoryId = 1, amountCents = 100, ...rest } = overrides;
  return {
    date: '2026-03-01', dateIsEstimated: false, accountId: 1, text: 'Teil', note: '',
    lines: [{ categoryId, amountCents, expression: null }],
    transfer: false, correction: false, linked: false,
    ...rest,
  };
}

describe('combineBlock', () => {
  test('parts of different deposits with a share of the other sign block', () => {
    const parts = [
      part({ amountCents: -100, deposits: [{ depositId: 1, cents: -100 }] }),
      part({ amountCents: 50, deposits: [{ depositId: 2, cents: 50 }] }),
    ];
    expect(combineBlock(parts)).toBe('deposit');
  });
});

describe('combineParts', () => {
  test('one category becomes one amount with a formula', () => {
    const parts = [
      part({ text: 'Zinsen', categoryId: 7, amountCents: 410 }),
      part({ text: 'Steuer', categoryId: 7, amountCents: -108 }),
    ];
    const result = combineParts(parts);
    expect(result.input.lines).toEqual([{ categoryId: 7, amountCents: 302, expression: '=4,10-1,08' }]);
    expect(result.lineOf).toEqual([[0], [0]]);
    expect(result.input.totalCents).toBeNull();
  });

  test('different categories stay parts, largest first', () => {
    const parts = [
      part({ text: 'Klein', categoryId: 2, amountCents: -25000, date: '2026-03-02' }),
      part({ text: 'Gross', categoryId: 1, amountCents: -70000, date: '2026-03-03' }),
    ];
    const result = combineParts(parts);
    expect(result.input.lines.map((l) => l.categoryId)).toEqual([1, 2]);
    expect(result.input.totalCents).toBeNull();
    expect(result.lineOf).toEqual([[1], [0]]);
    expect(result.input.text).toBe('Gross');
    expect(result.input.date).toBe('2026-03-03');
  });

  test('two parts of one category next to another', () => {
    const parts = [
      part({ categoryId: 1, amountCents: -5000 }),
      part({ categoryId: 2, amountCents: -2000 }),
      part({ categoryId: 1, amountCents: -1000 }),
    ];
    const result = combineParts(parts);
    expect(result.input.lines).toEqual([
      { categoryId: 1, amountCents: -6000, expression: '=-50,00-10,00' },
      { categoryId: 2, amountCents: -2000, expression: null },
    ]);
    expect(result.lineOf).toEqual([[0], [1], [0]]);
  });

  test('without a category is a group of its own', () => {
    const parts = [
      part({ categoryId: null, amountCents: -500 }),
      part({ categoryId: 3, amountCents: -100 }),
      part({ categoryId: null, amountCents: -300 }),
    ];
    const result = combineParts(parts);
    expect(result.input.lines).toEqual([
      { categoryId: null, amountCents: -800, expression: '=-5,00-3,00' },
      { categoryId: 3, amountCents: -100, expression: null },
    ]);
    expect(result.lineOf).toEqual([[0], [1], [0]]);
  });

  test('a sum formula is taken over with its terms', () => {
    const parts = [
      { ...part({ text: 'Vorher', date: '2026-03-01', amountCents: -95000 }), lines: [{ categoryId: 7, amountCents: -95000, expression: '=-700,00-250,00' }] },
      part({ text: 'Nachher', categoryId: 7, amountCents: -5000, date: '2026-03-02' }),
    ];
    const result = combineParts(parts);
    expect(result.input.lines).toEqual([{ categoryId: 7, amountCents: -100000, expression: '=-700,00-250,00-50,00' }]);
  });

  test('a single line keeps its expression', () => {
    const parts = [{ ...part({ categoryId: 4, amountCents: -64500 }), lines: [{ categoryId: 4, amountCents: -64500, expression: '=-145-500' }] }];
    const result = combineParts(parts);
    expect(result.input.lines).toEqual([{ categoryId: 4, amountCents: -64500, expression: '=-145-500' }]);
  });

  test('a split booking is flattened', () => {
    const parts = [
      {
        ...part({ text: 'Aufgeteilt', date: '2026-03-01' }),
        lines: [
          { categoryId: 1, amountCents: -100, expression: null },
          { categoryId: 2, amountCents: -200, expression: null },
        ],
      },
      part({ text: 'Gross', categoryId: 3, amountCents: -5000, date: '2026-03-02' }),
    ];
    const result = combineParts(parts);
    expect(result.input.lines.map((l) => l.categoryId)).toEqual([3, 2, 1]);
    expect(result.lineOf[0]).toHaveLength(2);
    expect(result.lineOf[0]).toEqual([2, 1]);
    expect(result.lineOf[1]).toEqual([0]);
  });

  test('amounts that cancel out stay as a zero line', () => {
    const parts = [
      part({ categoryId: 5, amountCents: 1000 }),
      part({ categoryId: 5, amountCents: -1000 }),
    ];
    const result = combineParts(parts);
    expect(result.input.lines).toEqual([{ categoryId: 5, amountCents: 0, expression: '=10,00-10,00' }]);
  });

  test('a formula over 200 characters becomes a plain amount', () => {
    const parts = Array.from({ length: 40 }, (_, i) => part({ categoryId: 6, amountCents: -123456 - i }));
    const result = combineParts(parts);
    expect(result.input.lines).toHaveLength(1);
    const [line] = result.input.lines;
    expect(line?.expression).toBeNull();
    expect(line?.amountCents).toBe(parts.reduce((sum, p) => sum + p.lines.reduce((s, l) => s + l.amountCents, 0), 0));
  });

  test('notes stay whole within 2000 characters', () => {
    const first = 'a'.repeat(1500);
    const second = 'b'.repeat(600);
    const third = 'c'.repeat(100);
    const parts = [
      part({ date: '2026-03-03', note: third }),
      part({ date: '2026-03-01', note: first }),
      part({ date: '2026-03-02', note: second }),
    ];
    const result = combineParts(parts);
    expect(result.input.note).toBe(`${first}\n${third}`);
  });

  test('the main part wins by amount, then by date', () => {
    const byAmount = [
      part({ date: '2026-03-05', amountCents: 100 }),
      part({ date: '2026-03-01', amountCents: 500 }),
    ];
    expect(mainPart(byAmount)).toBe(1);

    const byDate = [
      part({ date: '2026-03-05', amountCents: 500 }),
      part({ date: '2026-03-01', amountCents: -500 }),
    ];
    expect(mainPart(byDate)).toBe(1);

    const byIndex = [
      part({ date: '2026-03-01', amountCents: 500 }),
      part({ date: '2026-03-01', amountCents: -500 }),
    ];
    expect(mainPart(byIndex)).toBe(0);
  });
});

describe('joinNotes', () => {
  test('empty notes are dropped and the rest is joined with a line break', () => {
    expect(joinNotes(['', 'eins', '', 'zwei'])).toBe('eins\nzwei');
  });
});

describe('combineBlock', () => {
  const blockCases: [string, CombinePart[]][] = [
    ['too_few', [part()]],
    ['account', [part({ accountId: 1 }), part({ accountId: 2 })]],
    ['month', [part({ date: '2026-03-01' }), part({ date: '2026-04-01' })]],
    ['transfer', [part(), part({ transfer: true })]],
    ['correction', [part(), part({ correction: true })]],
    ['linked', [part(), part({ linked: true })]],
  ];

  test.each(blockCases)('blocks: %s', (block, parts) => {
    expect(combineBlock(parts)).toBe(block);
  });

  test('without a reason there is no block', () => {
    expect(combineBlock([part(), part({ date: '2026-03-09' })])).toBeNull();
  });
});

describe('sumTerms', () => {
  test('sumTerms reads plain sums only', () => {
    expect(sumTerms('=4,10-1,08', 302)).toEqual([410, -108]);
    expect(sumTerms('=-145-500', -64500)).toEqual([-14500, -50000]);
    expect(sumTerms('=3*5', 1500)).toBeNull();
    expect(sumTerms('=(1+2)', 300)).toBeNull();
    expect(sumTerms('=5', 500)).toBeNull();
    expect(sumTerms(null, 500)).toBeNull();
    expect(sumTerms('=1+2', 999)).toBeNull();
  });
});

describe('combineBlock with shares', () => {
  test('shares that add up to more than the combined total block', () => {
    const parts = [
      part({ amountCents: -100, deposits: [{ depositId: 1, cents: -100 }] }),
      part({ amountCents: -100, deposits: [{ depositId: 2, cents: -100 }] }),
      part({ amountCents: 50 }),
    ];
    expect(combineBlock(parts)).toBe('deposit');
  });
});
