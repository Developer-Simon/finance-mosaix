import { describe, expect, test } from 'vitest';
import type { DepositReport, DepositTerms } from '@mosaix/core';
import { maturityOf } from '@mosaix/core/deposits';
import { laneOf, position, referenceDate, savingsWidth, visibleDeposits } from '../../src/renderer/src/deposits/timelineModel';

type DepositRow = DepositReport['deposits'][number];

const TERMS: DepositTerms = { principalCents: 1_500_000, rateMilli: 2800, start: '2025-12-15', months: 12, mode: 'end' };

interface RowOver {
  due?: boolean;
  stand?: number;
  closeDate?: string | null;
  closedOn?: string | null;
  terms?: Partial<DepositTerms> | null;
}

/** Eine Festgeld-Zeile mit TERMS als Vorgabe. */
function row(over: RowOver = {}): DepositRow {
  const terms = over.terms === null ? null : { ...TERMS, ...over.terms };
  return {
    deposit: { id: 1, name: 'Festgeld', terms, closedOn: over.closedOn ?? null, sortOrder: 0 },
    maturity: terms ? maturityOf(terms) : null,
    closeDate: over.closeDate ?? null,
    due: over.due ?? false,
    stand: { cents: over.stand ?? 0, expression: null, kind: 'computed' },
    suggestedCents: null,
    since: null,
  };
}

describe('deposit timeline model', () => {
  test('positions count months and days', () => {
    expect(position('2026-01-01', 2026)).toBe(0);
    expect(position('2027-01-01', 2026)).toBeCloseTo(33.333, 2);
    expect(position('2026-12-16', 2026)).toBeCloseTo((11 + 15 / 31) / 36 * 100, 5);
    expect([position('2020-05-05', 2026), position('2040-05-05', 2026)]).toEqual([0, 100]);
  });

  test('a due contract is cut at the start and labelled behind today', () => {
    const lane = laneOf(row({ due: true }), 2026, '2026-12-23');
    expect(lane.bar).toMatchObject({ left: 0, cutStart: true, cutEnd: false });
    expect(lane.bar!.width).toBeCloseTo((12 / 36) * 100, 5);
    expect(lane.label).toMatchObject({ kind: 'due', date: '2026-12-15', side: 'after', at: (12 / 36) * 100 });
  });

  test('a long contract ends at the edge with its date', () => {
    const lane = laneOf(row({ terms: { start: '2026-06-01', months: 60 } }), 2026, '2026-12-23');
    expect(lane.bar).toMatchObject({ cutEnd: true });
    expect(lane.label).toMatchObject({ kind: 'until', date: '2031-06-01', side: 'inside', at: 100 });
  });

  test('an early repayment shortens the bar', () => {
    const lane = laneOf(row({ closeDate: '2026-07-01' }), 2026, '2026-12-23');
    expect(lane.bar!.left + lane.bar!.width).toBeCloseTo((7 / 36) * 100, 5);
    expect(lane.label).toMatchObject({ kind: 'repaid', date: '2026-07-01' });
    expect(laneOf(row({ closeDate: '2026-07-01', closedOn: '2026-07-01' }), 2026, '2026-12-23').label.kind).toBe('ended');
  });

  test('contracts without terms have no bar', () => {
    expect(laneOf(row({ terms: null }), 2026, '2026-12-23')).toMatchObject({ bar: null, label: { kind: 'no_terms', date: null, at: 0 } });
  });

  test('visible rows cover every stand in the total', () => {
    const past = row({ stand: 1_542_000 });                       // fällig 2026-12-15
    expect(visibleDeposits([past], 2030)).toEqual([past]);        // zählt noch zu „gebunden“
    expect(visibleDeposits([row({ stand: 0 })], 2030)).toEqual([]);
    expect(visibleDeposits([row({ stand: 0, due: true })], 2030)).toHaveLength(1);
    expect(visibleDeposits([row({ stand: 0, terms: { start: '2027-01-01' } })], 2023)).toEqual([]);
  });

  test('the savings bar runs to today plus a little, at most the edge', () => {
    expect(savingsWidth(2026, '2026-12-23')).toBeCloseTo(position('2026-12-23', 2026) + 7, 5);
    expect(savingsWidth(2026, '2028-12-31')).toBe(100);
  });
});

test('der Stichtag folgt dem gezeigten Monat, im laufenden Monat ist es heute', () => {
  expect(referenceDate('2026-12', '2026-12-23')).toBe('2026-12-23');
  expect(referenceDate('2026-02', '2026-12-23')).toBe('2026-02-28');
  expect(referenceDate('2028-02', '2026-12-23')).toBe('2028-02-29');
});

test('der Fortschritt reicht bis zum Stichtag, die Beschriftung bleibt bei heute', () => {
  const due = row({ due: true });
  const early = laneOf(due, 2026, '2026-12-23', '2026-01-31');
  const late = laneOf(due, 2026, '2026-12-23', '2026-12-23');
  expect(early.label).toEqual(late.label);
  const running = row({ terms: { start: '2026-01-01', months: 24 } });
  expect(laneOf(running, 2026, '2026-12-23', '2026-06-30').bar!.progress).toBeLessThan(laneOf(running, 2026, '2026-12-23').bar!.progress);
});

test('der Balken deckt ganze Monate: vom Startmonat bis einschließlich Endmonat', () => {
  const ended = laneOf(row({ terms: { start: '2025-03-15', months: 24 }, closeDate: '2026-01-05', closedOn: '2026-01-05' }), 2026, '2026-12-23');
  expect(ended.bar!.left).toBe(0);
  expect(ended.bar!.width).toBeCloseTo(100 / 36, 5);
  const inside = laneOf(row({ terms: { start: '2026-03-15', months: 6 } }), 2026, '2026-12-23');
  expect(inside.bar!.left).toBeCloseTo((2 / 36) * 100, 5);
  expect(inside.bar!.width).toBeCloseTo((7 / 36) * 100, 5);
});

test('ohne Ende läuft der Balken bis kurz hinter den Stichtag und fadet aus', () => {
  const open = row({ terms: { principalCents: 0, start: '2026-03-01', months: 0, saving: { cents: 100, everyMonths: 1 } } });
  const lane = laneOf(open, 2026, '2026-12-23', '2026-06-30');
  expect(lane.bar).toMatchObject({ open: true });
  expect(lane.bar!.left + lane.bar!.width).toBeCloseTo(savingsWidth(2026, '2026-06-30'), 5);
  expect(lane.label).toMatchObject({ kind: 'open_end', date: null });
  expect(visibleDeposits([open], 2026)).toHaveLength(1);
});

test('ohne Laufzeit reicht der Balken vom ersten bekannten Monat bis zum Ende', () => {
  const ended = { ...row({ terms: null, closeDate: '2026-12-27', closedOn: '2026-12-27' }), since: '2026-03-01' };
  const lane = laneOf(ended, 2026, '2026-12-27');
  expect(lane.bar!.left).toBeCloseTo((2 / 36) * 100, 5);
  expect(lane.bar!.left + lane.bar!.width).toBeCloseTo((12 / 36) * 100, 5);
  expect(lane.label).toMatchObject({ kind: 'ended', date: '2026-12-27' });
  const running = { ...row({ terms: null }), since: '2025-05-01' };
  expect(laneOf(running, 2026, '2026-12-27', '2026-06-30').bar).toMatchObject({ left: 0, open: true, cutStart: true });
  expect(laneOf(row({ terms: null }), 2026, '2026-12-27').bar).toBeNull();
});
