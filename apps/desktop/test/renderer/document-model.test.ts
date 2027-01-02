import { describe, expect, test } from 'vitest';
import type { DocumentDecisions, DocumentPlan, PlannedEntry, PlannedHoldings, PlannedSecurity } from '@mosaix/core/documents';
import type { StatementPlan, StatementRow } from '@mosaix/core/statements';
import {
  allPrices, allQuantities, documentChoicesMissing, documentRowKeys, documentsOpen, groupEntries, withEntry, withTransferDepot,
} from '../../src/renderer/src/statements/documentModel';

const security = (key: string, name: string): PlannedSecurity => ({
  key, ref: { name, isin: null, symbol: null }, target: { create: { name } }, known: false,
});

const entry = (key: string, over: Partial<PlannedEntry> = {}): PlannedEntry => ({
  key, form: 'trade', label: 'order', securityKey: 'isin:a', toSecurityKey: null, depotId: 1, otherDepot: null,
  date: '2026-03-01', valueDate: '2026-03-03', quantity: 5, amountCents: 10000, feeCents: 0,
  choice: { as: 'new' }, options: [], reason: null, estimate: null, missing: 0, booking: null, ...over,
});

const plan = (entries: PlannedEntry[], securities: PlannedSecurity[] = []): DocumentPlan => ({
  securities, depots: [{ id: 1, name: 'Depot Eins' }, { id: 2, name: 'Depot Zwei' }], entries, known: 0,
  holdings: [], interest: [], rowLinks: [], open: [], tradePrices: 0, counts: { trades: entries.length, prices: 0, rates: 0 },
});

describe('groupEntries', () => {
  test('offene Gruppen zuerst, dann nach Name; je Gruppe die neuesten zuerst', () => {
    const p = plan(
      [
        entry('t1', { securityKey: 'isin:z', date: '2026-01-05' }),
        entry('t2', { securityKey: 'isin:z', date: '2026-02-05', choice: null }),
        entry('t3', { securityKey: 'isin:a', date: '2026-03-05' }),
        entry('t4', { securityKey: 'isin:a', date: '2026-04-05' }),
      ],
      [security('isin:a', 'Alpha ETF'), security('isin:z', 'Zeta ETF')],
    );
    const groups = groupEntries(p);
    expect(groups.map((g) => g.security.ref.name)).toEqual(['Zeta ETF', 'Alpha ETF']);
    expect(groups.map((g) => g.open)).toEqual([1, 0]);
    expect(groups[1]!.entries.map((e) => e.key)).toEqual(['t4', 't3']);
  });

  test('ein Wertpapier ohne Eintrag im Plan bekommt den Schlüssel als Namen', () => {
    const groups = groupEntries(plan([entry('t1', { securityKey: 'name:unbekannt' })]));
    expect(groups[0]!.security.ref.name).toBe('name:unbekannt');
  });
});

describe('withEntry', () => {
  test('ändert nur den einen Vorgang und lässt die Eingabe unberührt', () => {
    const before: DocumentDecisions = { entries: { a: { choice: { as: 'skip' } }, b: { choice: { as: 'new' } } } };
    const after = withEntry(before, 'a', { booking: null });
    expect(after.entries).toEqual({ a: { choice: { as: 'skip' }, booking: null }, b: { choice: { as: 'new' } } });
    expect(before.entries).toEqual({ a: { choice: { as: 'skip' } }, b: { choice: { as: 'new' } } });
  });
});

describe('withTransferDepot', () => {
  test('setzt das Zieldepot für alle Positionen desselben Belegs, nicht für andere', () => {
    const p = plan([
      entry('transfer|in|R1|isin|5|2026-03-01', { form: 'transfer', label: 'in' }),
      entry('transfer|in|R1|isin|7|2026-03-02', { form: 'transfer', label: 'in' }),
      entry('transfer|in|R2|isin|9|2026-03-03', { form: 'transfer', label: 'in' }),
    ]);
    const next = withTransferDepot({}, p, 'transfer|in|R1|isin|5|2026-03-01', 'foreign');
    expect(next.entries).toEqual({
      'transfer|in|R1|isin|5|2026-03-01': { otherDepot: 'foreign' },
      'transfer|in|R1|isin|7|2026-03-02': { otherDepot: 'foreign' },
    });
  });
});

describe('documentRowKeys', () => {
  // Zeile mit neuer Buchung; übersprungene und gruppierte Zeilen fallen weg.
  const row = (key: string) => ({
    key, booking: 'new', partner: null, ownTransfer: false, open: [],
    suggestion: { text: key, textSource: null, categoryId: null, categorySource: null },
  }) as unknown as StatementRow;

  test('neu gebuchte Zeilen gehen an den Plan; übersprungene und gruppierte nicht', () => {
    const plan = { statements: [{ rows: [row('a'), row('b'), row('c')] }] } as unknown as StatementPlan;
    const groups = [{ id: 'g', keys: ['c'], text: '', booking: null, candidates: [] }];
    expect(documentRowKeys(plan, { b: { booking: 'skip' } }, groups)).toEqual(['a']);
  });
});

describe('Zins-IBAN, die als erledigt gilt', () => {
  test('braucht keine Wahl und sperrt den Schritt nicht, auch ohne Bankkonto', () => {
    const proposals = { depots: [], interest: [{ iban: 'DE55', bankAccountId: null, settled: true }] };
    expect(documentsOpen(proposals)).toBe(false);
    expect(documentChoicesMissing(proposals, { depots: {}, interestAccounts: {} })).toBe(false);
  });
});

const holding = (over: Partial<PlannedHoldings> = {}): PlannedHoldings => ({
  key: 'holdings|scalable|2026-03-31', broker: 'scalable', depotId: 1, date: '2026-03-31', omitted: [],
  prices: [], equalPrices: 0, quantities: [], ...over,
});

const price = (key: string, state: 'new' | 'conflict', choice: 'take' | 'keep' | null = null) =>
  ({ key, securityKey: 'isin:a', month: '2026-03', micro: 1_000_000, appMicro: null, state, choice });

const quantity = (key: string, over: Partial<PlannedHoldings['quantities'][number]> = {}): PlannedHoldings['quantities'][number] =>
  ({ key, securityKey: 'isin:a', statement: 145, app: 140, loose: 0, options: ['add', 'leave'], addAs: 'buy', noPrice: false, choice: null, ...over });

const holdingsPlan = (items: PlannedHoldings[]): DocumentPlan => ({ ...plan([]), holdings: items });

describe('allPrices', () => {
  test('ändert nur Konflikte, neue Kurse bleiben, alle Auszüge zusammen', () => {
    const p = holdingsPlan([
      holding({ prices: [price('p1', 'conflict'), price('p2', 'new', 'take')] }),
      holding({ key: 'holdings|trade_republic|2026-03-31', broker: 'trade_republic', prices: [price('p3', 'conflict')] }),
    ]);
    const next = allPrices({ prices: { p2: 'keep' } }, p, 'take');
    expect(next.prices).toEqual({ p1: 'take', p2: 'keep', p3: 'take' });
  });

  test('„Alle behalten“ setzt nur die Konflikte auf keep', () => {
    const p = holdingsPlan([holding({ prices: [price('p1', 'conflict'), price('p2', 'new', 'take')] })]);
    expect(allPrices({}, p, 'keep').prices).toEqual({ p1: 'keep' });
  });

  test('ohne Konflikt ändert sich nichts', () => {
    const d: DocumentDecisions = { entries: { x: { choice: { as: 'new' } } } };
    expect(allPrices(d, holdingsPlan([holding({ prices: [price('p1', 'new', 'take')] })]), 'take')).toEqual(d);
  });
});

describe('allQuantities', () => {
  test('„Alle ergänzen“ setzt die Abweichungen auf add, Zeilen mit „Zuordnen“ bleiben', () => {
    const p = holdingsPlan([holding({
      quantities: [
        quantity('q1'),
        quantity('q2', { options: ['add', 'leave', 'assign'], choice: 'assign' }),
        quantity('q3', { choice: 'leave' }),
      ],
    })]);
    const next = allQuantities({ quantities: { q2: 'assign' } }, p, 'add');
    expect(next.quantities).toEqual({ q1: 'add', q2: 'assign', q3: 'add' });
  });

  test('„Alle lassen“ setzt auf leave, Zuordnen bleibt', () => {
    const p = holdingsPlan([holding({ quantities: [quantity('q1'), quantity('q2', { options: ['add', 'leave', 'assign'] })] })]);
    const next = allQuantities({ quantities: { q2: 'assign' } }, p, 'leave');
    expect(next.quantities).toEqual({ q1: 'leave', q2: 'assign' });
  });
});

describe('allQuantities ohne Kurs', () => {
  const p = holdingsPlan([holding({ quantities: [quantity('q1'), quantity('q2', { noPrice: true })] })]);

  test('adding all leaves out the rows without a price', () => {
    expect(allQuantities({}, p, 'add').quantities).toEqual({ q1: 'add' });
  });

  test('leaving all includes them', () => {
    expect(allQuantities({}, p, 'leave').quantities).toEqual({ q1: 'leave', q2: 'leave' });
  });
});
