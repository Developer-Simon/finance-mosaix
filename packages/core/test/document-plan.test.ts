import { beforeEach, describe, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances';
import type { Db } from '../src/db/database';
import { type DocumentInput, type ImportRow, type PlannedEntry } from '../src/documents';
import { securityKey } from '../src/documents/assign';
import { fingerprintOf, planTrades } from '../src/documents/entries';
import { planLinks } from '../src/documents/links';
import { planExchanges } from '../src/documents/moves';
import type { DocumentFile } from '../src/documents/types';
import { createAccount } from '../src/ledger/accounts';
import type { LedgerHistory } from '../src/ledger/history';
import { contextFor, doc, EXAMPLE_DEPOTS, file, IBAN_A, IBAN_B, plan } from './document-helpers';
import { UnresolvedConflictsError } from '../src/errors';
import { evaluateDocuments, planDocuments } from '../src/documents/plan';
import { saves, security, setup, trade } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
let account: number;
let food: number;

beforeEach(() => {
  ({ db, history } = setup());
  account = createAccount(db, 'TR').id;
  food = (db.prepare("SELECT id FROM categories WHERE name = 'Lebensmittel'").get() as { id: number }).id;
  // Bankkonto mit der IBAN des Beispiels; Buchungen auf `account` gelten als Buchungen dieses Kontos.
  createBankAccount(db, { name: 'Girokonto', kind: 'giro', accountId: account, rateMilli: null, iban: IBAN_A });
});

/** Buchung auf einem Konto mit einer Zeile; Betrag mit Vorzeichen. */
const book = (date: string, cents: number, accountId = account): number =>
  history.apply([{ type: 'create', input: { date, accountId, text: 'Test', lines: [{ categoryId: food, amountCents: cents }] } }]).created[0]!;

/** Zeile eines Auszugs der IBAN des Beispiels, wenn nichts anderes angegeben ist. */
const row = (key: string, date: string, cents: number, more: Partial<ImportRow> = {}): ImportRow =>
  ({ key, iban: IBAN_A, accountId: account, date, cents, text: 'Lastschrift', ...more });

/** Abrechnungen und Umtausche des Imports wie im Abgleich, aber ohne Schreiben in die Datenbank. */
const run = (files: DocumentFile[], rows: ImportRow[] = [], decisions: DocumentInput['decisions'] = {}) => {
  const input: DocumentInput = { files, depots: {}, interestAccounts: {}, decisions, rows, statementIbans: [] };
  const ctx = contextFor(db, files, decisions);
  const entries: PlannedEntry[] = [...planTrades(files, ctx).entries, ...planExchanges(files, ctx).entries];
  const { rowLinks } = planLinks(db, ctx, entries, input);
  return { entries, rowLinks };
};

const bookingOf = (files: DocumentFile[], rows: ImportRow[] = [], decisions: DocumentInput['decisions'] = {}) => {
  const { entries } = run(files, rows, decisions);
  return entries[0]!.booking!;
};

describe('Verknüpfung mit Buchungen und Zeilen', () => {
  test('eine Buchung am Tag des Kaufs wird vorausgewählt', () => {
    const id = book('2026-01-05', -500_00);
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))]);
    expect(booking.candidates).toEqual([{ pick: { id }, date: '2026-01-05', text: 'Test' }]);
    expect(booking.picked).toEqual({ id });
  });

  test('ein Auszug nach dem Kauf wird vorausgewählt', () => {
    const { entries, rowLinks } = run(
      [file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))],
      [row('R1', '2026-01-07', -500_00)],
    );
    expect(entries[0]!.booking!.picked).toEqual({ row: 'R1' });
    expect(rowLinks).toEqual([]);
  });

  test('ein Auszug vor dem Kauf wird vorausgewählt', () => {
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))], [row('R1', '2026-01-03', -500_00)]);
    expect(booking.picked).toEqual({ row: 'R1' });
  });

  test('Buchung und Auszug mit gleichem Betrag bleiben ohne Vorauswahl', () => {
    book('2026-01-05', -500_00);
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))], [row('R1', '2026-01-05', -500_00)]);
    expect(booking.candidates).toHaveLength(2);
    expect(booking.picked).toBeNull();
  });

  test('zwei gleiche Beträge in einer Woche bleiben ohne Vorauswahl', () => {
    book('2026-01-05', -500_00);
    book('2026-01-06', -500_00);
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))]);
    expect(booking.candidates).toHaveLength(2);
    expect(booking.picked).toBeNull();
  });

  test('Wertstellung am 2. Januar passt zu einem Kauf vom 30. Dezember', () => {
    const id = book('2026-01-02', -500_00);
    const booking = bookingOf([file(doc.buy('2025-12-30', 10, 500_00, { iban: IBAN_A, valueDate: '2026-01-02' }))]);
    expect(booking.picked).toEqual({ id });
  });

  test('ein Abstand von mehr als fünf Tagen zählt nicht', () => {
    book('2026-01-20', -500_00);
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))]);
    expect(booking.candidates).toEqual([]);
    expect(booking.picked).toBeNull();
  });

  test('eine Buchung auf fremdem Konto zählt nicht', () => {
    const other = createAccount(db, 'Fremd').id;
    book('2026-01-05', -500_00, other);
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))]);
    expect(booking.candidates).toEqual([]);
  });

  test('Zeilen einer anderen IBAN zählen nicht', () => {
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))], [row('R1', '2026-01-05', -500_00, { iban: IBAN_B, accountId: null })]);
    expect(booking.candidates).toEqual([]);
  });

  test('eine Buchung mit Festgeld zählt nicht', () => {
    const transactionId = book('2026-01-05', -500_00);
    const depositId = Number(db.prepare("INSERT INTO deposits (name) VALUES ('Festgeld')").run().lastInsertRowid);
    db.prepare("INSERT INTO deposit_links (transaction_id, deposit_id, role) VALUES (?, ?, 'interest')").run(transactionId, depositId);
    const booking = bookingOf([file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))]);
    expect(booking.candidates).toEqual([]);
  });

  test('ein Verkauf sucht +Betrag, eine Dividende ebenso', () => {
    const sold = book('2026-01-05', 500_00);
    const paid = book('2026-01-06', 12_00);
    expect(bookingOf([file(doc.sell('2026-01-05', 10, 500_00, { iban: IBAN_A }))]).picked).toEqual({ id: sold });
    expect(bookingOf([file(doc.dividend('2026-01-06', 10, 12_00, { iban: IBAN_A }))]).picked).toEqual({ id: paid });
  });

  test('ein Umtausch mit Steuer sucht −Steuer, ohne Steuer gibt es keine Buchung', () => {
    const taxed = book('2026-01-05', -3_00);
    const withTax = run([file(doc.exchange('2026-01-05', 10, { taxCents: 3_00 }))]).entries[0]!.booking!;
    expect(withTax.picked).toEqual({ id: taxed });
    expect(run([file(doc.exchange('2026-01-05', 10))]).entries[0]!.booking).toBeNull();
  });

  test('eine Entscheidung gewinnt über die Vorauswahl, null verknüpft nicht', () => {
    book('2026-01-05', -500_00);
    const second = book('2026-01-05', -500_00);
    const buy = doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A });
    const files = [file(buy)];
    const fingerprint = fingerprintOf(buy);
    expect(bookingOf(files, [], { entries: { [fingerprint]: { booking: { id: second } } } }).picked).toEqual({ id: second });
    expect(bookingOf(files, [], { entries: { [fingerprint]: { booking: null } } }).picked).toBeNull();
  });
});

describe('Zeilen mit gespeicherten Vorgängen', () => {
  const stored = (cents: number, date = '2026-01-05'): void => {
    history.apply([security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...saves(db, trade('buy', date, 10, cents))]);
  };

  test('eine eindeutige Zeile wird mit dem gespeicherten Kauf verknüpft', () => {
    stored(500_00);
    const { rowLinks } = run([], [row('R9', '2026-01-05', -500_00, { iban: '', accountId: null })]);
    const tradeId = (db.prepare('SELECT id FROM trades').get() as { id: number }).id;
    expect(rowLinks).toEqual([{ row: 'R9', tradeId, kind: 'buy', securityName: 'Beispiel ETF', linked: true }]);
  });

  test('die Entscheidung false schaltet die Verknüpfung ab', () => {
    stored(500_00);
    const { rowLinks } = (() => {
      const input: DocumentInput = {
        files: [], depots: {}, interestAccounts: {}, decisions: { rowLinks: { R9: false } },
        rows: [row('R9', '2026-01-05', -500_00, { iban: '', accountId: null })], statementIbans: [],
      };
      const ctx = contextFor(db, [], input.decisions);
      return planLinks(db, ctx, [], input);
    })();
    expect(rowLinks).toHaveLength(1);
    expect(rowLinks[0]!.linked).toBe(false);
  });

  test('zwei gleiche gespeicherte Käufe am selben Tag ergeben keine Verknüpfung', () => {
    history.apply([security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...saves(db, trade('buy', '2026-01-05', 10, 500_00), trade('buy', '2026-01-05', 10, 500_00))]);
    const { rowLinks } = run([], [row('R9', '2026-01-05', -500_00, { iban: '', accountId: null })]);
    expect(rowLinks).toEqual([]);
  });

  test('eine Zeile, die ein Dokument beansprucht, wird nicht verknüpft', () => {
    stored(500_00);
    const { rowLinks } = run(
      [file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))],
      [row('R9', '2026-01-05', -500_00)],
    );
    expect(rowLinks).toEqual([]);
  });

  test('ein gespeicherter Kauf mit Buchung ist keine Verknüpfung wert', () => {
    const id = book('2026-01-05', -500_00);
    history.apply([security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...saves(db, trade('buy', '2026-01-05', 10, 500_00, { transactionId: id }))]);
    const { rowLinks } = run([], [row('R9', '2026-01-05', -500_00, { iban: '', accountId: null })]);
    expect(rowLinks).toEqual([]);
  });
});

describe('Jede Zeile reserviert ihren Vorgang, eine Buchung zählt einmal', () => {
  const input = (files: DocumentFile[], decisions: DocumentInput['decisions'] = {}, rows: ImportRow[] = []): DocumentInput =>
    ({ files, depots: EXAMPLE_DEPOTS, interestAccounts: {}, decisions, rows, statementIbans: [] });

  test('zwei gleiche Käufe: nur der zweite mit Buchung verknüpft den zweiten Vorgang', () => {
    const first = doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A });
    const second = doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A });
    const id = book('2026-01-05', -500_00);
    const { draft, links } = evaluateDocuments(db, input([file(first), file(second)], {
      entries: { [fingerprintOf(second)]: { booking: { id } } },
    }));
    const [securityId] = draft.securityIds();
    const ids = draft.trades(securityId!).map((trade) => trade.id).sort((a, b) => a - b);
    expect(links).toEqual([{ tradeId: ids[1], pick: { id } }]);
  });

  test('eine gewählte Buchung auf fremdem Konto wird nicht verknüpft', () => {
    const other = createAccount(db, 'Fremd').id;
    const id = book('2026-01-05', -500_00, other);
    const buy = doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A });
    const { plan: result, links } = evaluateDocuments(db, input([file(buy)], {
      entries: { [fingerprintOf(buy)]: { booking: { id } } },
    }));
    expect(result.entries[0]!.booking?.picked).toBeNull();
    expect(links).toEqual([]);
  });

  test('eine Buchung gehört höchstens einer Abrechnung', () => {
    const id = book('2026-01-05', -500_00);
    const first = doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A });
    const second = doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A });
    const { plan: result, links } = evaluateDocuments(db, input([file(first), file(second)], {
      entries: { [fingerprintOf(first)]: { booking: { id } }, [fingerprintOf(second)]: { booking: { id } } },
    }));
    expect(links).toHaveLength(1);
    expect(result.entries.filter((entry) => entry.booking?.picked !== null && entry.booking?.picked !== undefined)).toHaveLength(1);
  });

  test('die Steuer eines Umtauschs verknüpft nur den Verkauf von A, nicht den Kauf von B', () => {
    const id = book('2026-01-05', -10_00);
    const exchange = doc.exchange('2026-01-05', 10, { taxCents: 10_00 });
    const { draft, links } = evaluateDocuments(db, input([file(exchange)], { entries: { [fingerprintOf(exchange)]: { booking: { id } } } }));
    const sells = draft.securityIds().flatMap((securityId) => draft.trades(securityId)).filter((trade) => trade.kind === 'sell');
    expect(sells).toHaveLength(1);
    expect(links).toEqual([{ tradeId: sells[0]!.id, pick: { id } }]);
  });

  test('ein Auszug, der Kandidat einer Abrechnung ist, wird nicht mit einem gespeicherten Kauf verknüpft', () => {
    // Gespeicherter Kauf auf einem anderen Depot: der Abrechnung nicht zugeordnet, aber im Fenster der Zeile.
    history.apply([
      { type: 'saveDepot', depotId: 9, name: 'Anderes Depot', bankAccountId: null },
      security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }),
      ...saves(db, trade('buy', '2026-01-08', 10, 500_00, { depotId: 9 })),
    ]);
    book('2026-01-06', -500_00);
    const { plan: result } = evaluateDocuments(db, input(
      [file(doc.buy('2026-01-05', 10, 500_00, { iban: IBAN_A }))], {}, [row('R9', '2026-01-06', -500_00)],
    ));
    expect(result.entries[0]!.booking?.picked).toBeNull();
    expect(result.entries[0]!.booking?.candidates.map((candidate) => candidate.pick)).toContainEqual({ row: 'R9' });
    expect(result.rowLinks).toEqual([]);
  });
});

describe('Plan eines Imports ohne Schreiben', () => {
  /** Zeilen aller Tabellen, für den Vergleich vor und nach dem Plan. */
  const tableCounts = (): [string, number][] =>
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
      .map(({ name }) => [name, (db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get() as { n: number }).n]);

  test('die Reihenfolge der Dateien ändert den Plan nicht', () => {
    const files = [
      file(doc.buy('2026-01-05', 10, 500_00, { ref: 'A1' })),
      file(doc.sell('2026-02-10', 4, 240_00, { ref: 'A2' })),
      file(doc.dividend('2026-03-01', 6, 12_00, { ref: 'A3' })),
    ];
    const forward = plan(db, files);
    const backward = plan(db, [...files].reverse());
    expect(backward).toEqual(forward);
    expect(forward.entries.map((entry) => entry.key).length).toBe(3);
  });

  test('der Plan schreibt nichts, auch mit Entscheidungen', () => {
    const files = [file(doc.buy('2026-01-05', 10, 500_00, { ref: 'W1' }))];
    const before = tableCounts();
    const first = plan(db, files);
    plan(db, files, { entries: { [first.entries[0]!.key]: { choice: { as: 'new' } } } });
    expect(tableCounts()).toEqual(before);
  });

  test('eine neue Abrechnung ist vorgewählt, eine Entscheidung ändert die Zählung', () => {
    const files = [file(doc.buy('2026-01-05', 10, 500_00, { ref: 'O1' }))];
    const preset = plan(db, files);
    const key = preset.entries[0]!.key;
    expect(preset.entries[0]!.choice).toEqual({ as: 'new' });
    expect(preset.open).not.toContain(key);
    expect(preset.counts.trades).toBe(1);

    const skipped = plan(db, files, { entries: { [key]: { choice: { as: 'skip' } } } });
    expect(skipped.counts.trades).toBe(0);
  });

  test('evaluateDocuments verknüpft den neuen Kauf mit der vorgewählten Zeile', () => {
    const files = [file(doc.buy('2026-01-05', 10, 500_00, { ref: 'L1' }))];
    const rows = [row('zeile-1', '2026-01-06', -500_00)];
    const { plan: result, links } = evaluateDocuments(db, {
      files, depots: EXAMPLE_DEPOTS, interestAccounts: {}, decisions: {}, rows, statementIbans: [],
    });
    expect(result.entries[0]!.booking?.picked).toEqual({ row: 'zeile-1' });
    expect(links).toHaveLength(1);
    expect(links[0]!.pick).toEqual({ row: 'zeile-1' });
    expect(links[0]!.tradeId).toBeGreaterThan(0);
  });

  test('ein neues Depot ohne Wahl wirft UnresolvedConflictsError', () => {
    const files = [file(doc.buy('2026-01-05', 10, 500_00, { ref: 'D1' }))];
    expect(() => plan(db, files, {}, {})).toThrow(UnresolvedConflictsError);
    expect(() => plan(db, files)).not.toThrow();
  });

  test('eine Zinsabrechnung ohne Bankkonto wirft, mit Bankkonto nicht', () => {
    const unknown = [file(doc.interest(IBAN_B, '2026-03-31', 1_234))];
    expect(() => plan(db, unknown)).toThrow(UnresolvedConflictsError);
    const known = [file(doc.interest(IBAN_A, '2026-03-31', 1_234))];
    expect(() => plan(db, known)).not.toThrow();
  });

  test('200 Abrechnungen werden in unter einer Sekunde geplant', () => {
    const start = Date.UTC(2025, 0, 1);
    const files = Array.from({ length: 200 }, (_, i) => {
      const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
      return file(doc.buy(date, 1, 100_00, { ref: `P${i}` }));
    });
    const began = performance.now();
    const result = plan(db, files);
    expect(performance.now() - began).toBeLessThan(1000);
    expect(result.entries).toHaveLength(200);
  });
});

describe('Fehlbestände über den ganzen Import', () => {
  const OTHER_DEPOT = { broker: 'scalable' as const, number: '3333333333' };
  const depots = { ...EXAMPLE_DEPOTS, 'scalable|3333333333': { create: { name: 'Zweites Depot' } } };
  /** Abrechnung oder Übertrag am Tag, Schlüssel nach Datum und Art. */
  const onDay = (date: string, plannedEntries: PlannedEntry[]) => plannedEntries.filter((entry) => entry.date === date);

  test('(a) Eingang aus fremdem Depot, späterer Verkauf: kein Fehlbestand', () => {
    const files = [
      file(doc.transfer('2026-01-02', 10, 'in')),
      file(doc.sell('2026-02-01', 10, 900_00, { ref: 'SA' })),
    ];
    const key = plan(db, files, {}, depots).entries.find((entry) => entry.form === 'transfer')!.key;
    const decisions = { entries: { [key]: { choice: { as: 'new' as const }, otherDepot: 'foreign' as const, investCents: 500_00 } } };
    const result = plan(db, files, decisions, depots);
    const sale = onDay('2026-02-01', result.entries)[0]!;
    expect(sale.missing).toBe(0);
    expect(result.open).not.toContain(sale.key);
  });

  test('(b) Umtausch A nach B, späterer Verkauf von B: kein Fehlbestand', () => {
    const sellB = { ...doc.sell('2026-03-01', 10, 1_000_00, { ref: 'US' }), security: { name: 'Beispiel Fonds', isin: 'IE00B0000002', symbol: null } };
    const files = [
      file(doc.buy('2026-01-05', 10, 500_00, { ref: 'UB' })),
      file(doc.exchange('2026-02-01', 10, { ref: 'UX' })),
      file(sellB),
    ];
    const result = plan(db, files, {}, depots);
    const sale = onDay('2026-03-01', result.entries)[0]!;
    expect(sale.missing).toBe(0);
  });

  test('(c) Übertrag von einem Depot in ein anderes, späterer Verkauf im Zieldepot: kein Fehlbestand', () => {
    const files = [
      file(doc.buy('2026-01-05', 10, 500_00, { ref: 'TB' })),
      file(doc.transfer('2026-02-01', 10, 'out', { ref: 'TO' })),
      file(doc.transfer('2026-02-01', 10, 'in', { ref: 'TI', depot: OTHER_DEPOT })),
      file(doc.sell('2026-03-01', 10, 900_00, { ref: 'TS', depot: OTHER_DEPOT })),
    ];
    const result = plan(db, files, {}, depots);
    const sale = onDay('2026-03-01', result.entries)[0]!;
    expect(sale.missing).toBe(0);
    expect(result.open).not.toContain(sale.key);
  });

  test('(d) ein echter Fehlbestand bleibt gemeldet und steht in open', () => {
    const files = [file(doc.sell('2026-02-01', 5, 450_00, { ref: 'FS' }))];
    const result = plan(db, files);
    const sale = onDay('2026-02-01', result.entries)[0]!;
    expect(sale.missing).toBeGreaterThan(0);
    expect(result.open).toContain(sale.key);
  });
});

describe('unbekannte Ids in der Eingabe stoppen den Abgleich', () => {
  const buy = doc.buy('2026-01-05', 10, 500_00);
  const key = fingerprintOf(buy);
  const input = (more: Partial<DocumentInput>): DocumentInput => ({
    files: [file(buy)], depots: EXAMPLE_DEPOTS, interestAccounts: {}, decisions: {}, rows: [], statementIbans: [], ...more,
  });

  test('fill und remove mit einer unbekannten Vorgangs-Id: UnresolvedConflictsError statt eines Fehlers', () => {
    expect(() => plan(db, [file(buy)], { entries: { [key]: { choice: { as: 'fill', tradeId: 999 } } } })).toThrow(UnresolvedConflictsError);
    expect(() => plan(db, [file(buy)], { entries: { [key]: { choice: { as: 'remove', tradeId: 999 } } } })).toThrow(UnresolvedConflictsError);
  });

  test('ein bekannter Vorgang als Wahl bleibt erlaubt', () => {
    history.apply([security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }), ...saves(db, trade('buy', '2026-01-05', 10, 500_00, { securityId: 1 }))]);
    expect(() => plan(db, [file(buy)], { entries: { [key]: { choice: { as: 'fill', tradeId: 1 } } } })).not.toThrow();
  });

  test('eine unbekannte Depot-Id in der Depotwahl: UnresolvedConflictsError', () => {
    expect(() => plan(db, [file(buy)], {}, { 'scalable|2345678901': { id: 999 } })).toThrow(UnresolvedConflictsError);
  });

  test('eine unbekannte Wertpapier-Id in der Entscheidung: UnresolvedConflictsError', () => {
    const securities = { [securityKey(doc.buy('2026-01-05', 1, 1_00).security)]: { id: 999 } };
    expect(() => plan(db, [file(buy)], { securities })).toThrow(UnresolvedConflictsError);
  });

  test('ein unbekanntes Bankkonto bei der Zinsabrechnung: UnresolvedConflictsError', () => {
    expect(() => planDocuments(db, input({ interestAccounts: { [IBAN_B]: 999 } }))).toThrow(UnresolvedConflictsError);
  });

  test('ein unbekanntes Zieldepot beim Übertrag: UnresolvedConflictsError', () => {
    expect(() => planDocuments(db, input({ decisions: { entries: { [key]: { otherDepot: 999 } } } }))).toThrow(UnresolvedConflictsError);
  });

  test('ein Wertpapier im Depot, das im Auszug fehlt, hat seinen Namen im Plan', () => {
    history.apply([
      security(1, 'Beispiel ETF', { isin: 'IE00B0000001' }),
      { type: 'saveDepot', depotId: 1, name: 'Scalable', bankAccountId: null },
      { type: 'setDepotNumber', broker: 'scalable', number: '2345678901', depotId: 1 },
    ]);
    history.apply(saves(db, trade('buy', '2026-01-05', 10, 1000_00, { depotId: 1 })));
    const empty = { ...doc.holdings('2026-03-31', 0), positions: [] };
    const result = plan(db, [file(empty)], {}, { 'scalable|2345678901': { id: 1 } });
    const isinKey = 'isin:ie00b0000001';
    expect(result.holdings[0]!.quantities.map((q) => q.securityKey)).toEqual([isinKey]);
    expect(result.securities.find((s) => s.key === isinKey)?.ref.name).toBe('Beispiel ETF');
  });
});

describe('Kurse aus Abrechnungen', () => {
  const input = (files: DocumentFile[], decisions: DocumentInput['decisions'] = {}): DocumentInput =>
    ({ files, depots: EXAMPLE_DEPOTS, interestAccounts: {}, decisions, rows: [], statementIbans: [] });

  test('Kurse aus Abrechnungen: nur Monate ohne Kurs, der spätere Tag gewinnt', () => {
    const files = [
      file(doc.buy('2026-01-05', 1, 1000, { priceMicro: 10_000_000, iban: IBAN_A })),
      file(doc.buy('2026-01-20', 1, 1100, { priceMicro: 11_000_000, iban: IBAN_A })),
    ];
    const off = planDocuments(db, input(files));
    expect(off.tradePrices).toBe(1);
    expect(off.counts.prices).toBe(0);
    const on = planDocuments(db, input(files, { tradePrices: true }));
    expect(on.counts.prices).toBe(1);
  });

  test('der spätere Tag gewinnt: der Entwurf trägt 11 Euro für 2026-01', () => {
    const files = [
      file(doc.buy('2026-01-05', 1, 1000, { priceMicro: 10_000_000, iban: IBAN_A })),
      file(doc.buy('2026-01-20', 1, 1100, { priceMicro: 11_000_000, iban: IBAN_A })),
    ];
    const { draft } = evaluateDocuments(db, input(files, { tradePrices: true }));
    expect(draft.ops()).toContainEqual(expect.objectContaining({
      type: 'setPrice', month: '2026-01', value: { micro: 11_000_000, expression: null },
    }));
  });

  test('eine Dividende liefert keinen Kurs', () => {
    const files = [file(doc.dividend('2026-01-15', 10, 50_00, { iban: IBAN_A }))];
    expect(planDocuments(db, input(files)).tradePrices).toBe(0);
  });
});
