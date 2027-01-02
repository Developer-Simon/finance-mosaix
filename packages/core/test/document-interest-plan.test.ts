import { beforeEach, describe, expect, test } from 'vitest';
import type { Db } from '../src/db/database';
import { createBankAccount, getBankAccount, isInterestBearing, rateAt, type BankAccountKind } from '../src/balances';
import type { DocumentFile, DocumentInput } from '../src/documents';
import { interestOps, planInterest } from '../src/documents/interest';
import type { InterestDoc } from '../src/documents/types';
import { interestChoice } from '../src/deposits/interest';
import { createAccount } from '../src/ledger/accounts';
import type { LedgerHistory } from '../src/ledger/history';
import { doc, file, IBAN_A } from './document-helpers';
import { setup } from './portfolio-helpers';

let db: Db;
let history: LedgerHistory;
let account: number;
let income: number;
let saving: number;
let food: number;

// Ein Konto der App, dessen Buchungen auf dem Buchungskonto landen. Kategorien: Gehalt (Einnahme), Sell/+Profit (Sparen), Lebensmittel (Ausgabe).
beforeEach(() => {
  ({ db, history } = setup());
  account = createAccount(db, 'TR').id;
  const categoryId = (name: string): number => (db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number }).id;
  income = categoryId('Gehalt');
  saving = categoryId('Sell/+Profit');
  food = categoryId('Lebensmittel');
});

/** Bankkonto mit IBAN des Beispiels, Buchungskonto `account`. */
const makeBank = (kind: BankAccountKind, rateMilli: number | null): number =>
  createBankAccount(db, { name: 'Tagesgeld', kind, accountId: account, rateMilli, iban: IBAN_A }).id;

/** Buchung auf dem Buchungskonto, als Batch angelegt. */
const book = (date: string, cents: number, categoryId: number, text = 'Gutschrift'): number =>
  history.apply([{ type: 'create', input: { date, accountId: account, text, lines: [{ categoryId, amountCents: cents }] } }]).created[0]!;

/** Zinsabrechnung desselben Kontos; Zeitraum und Buchungstag überschreibbar. */
const statement = (date: string, cents: number, more: Partial<InterestDoc> = {}): DocumentFile =>
  file(doc.interest(IBAN_A, date, cents, more));

const run = (bank: number | null, files: DocumentFile[], more: Partial<DocumentInput> = {}) => planInterest(db, {
  files, depots: {}, interestAccounts: bank === null ? {} : { [IBAN_A]: bank }, decisions: {}, rows: [], statementIbans: [], ...more,
});

describe('Zinsabrechnung: Buchung', () => {
  test('gezählter Zins mit gleichem Betrag: done, gleicher Satz ergibt keine Zeile', () => {
    const bank = makeBank('savings', 2000);
    const id = book('2026-02-01', 1298, income);
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned).toMatchObject({ state: 'done', booking: { id, date: '2026-02-01', cents: 1298 }, rates: [], mark: false, firstRate: false });
  });

  test('zulässige Buchung ohne Zinskennzeichnung: mark, vorgegeben als Zins', () => {
    const bank = makeBank('savings', 2000);
    const id = book('2026-02-01', 1298, saving, 'Verkauf');
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned).toMatchObject({ state: 'mark', mark: true, booking: { id } });
  });

  test('Vorgabe false: die Buchung wird nicht als Zins markiert', () => {
    const bank = makeBank('savings', 2000);
    book('2026-02-01', 1298, saving, 'Verkauf');
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })], {
      decisions: { interest: { [`interest|${IBAN_A}|2026-01-31`]: false } },
    })[0]!;
    expect(planned).toMatchObject({ state: 'mark', mark: false });
  });

  test('Buchung ohne zulässige Kategorie: no_category', () => {
    const bank = makeBank('savings', 2000);
    book('2026-02-01', 1298, food, 'Einkauf');
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned).toMatchObject({ state: 'no_category', mark: false });
  });

  test('Zeile des Imports mit gleicher IBAN, Betrag und Abstand: with_statement', () => {
    const bank = makeBank('savings', 2000);
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })], {
      rows: [{ key: 'row-1', iban: IBAN_A, accountId: null, date: '2026-02-03', cents: 1298, text: 'Zinsgutschrift' }],
    })[0]!;
    expect(planned).toMatchObject({ state: 'with_statement', booking: null });
  });

  test('gezählter Zins mit anderem Betrag im Fenster: other_amount', () => {
    const bank = makeBank('savings', 2000);
    const id = book('2026-01-05', 100, income, 'Zins');
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned).toMatchObject({ state: 'other_amount', booking: { id, date: '2026-01-05', cents: 100 } });
  });

  test('nichts gefunden: missing', () => {
    const bank = makeBank('savings', 2000);
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned).toMatchObject({ state: 'missing', booking: null });
  });

  test('zulässige Buchung geht vor einer näheren, nicht zulässigen mit gleichem Betrag: mark', () => {
    const bank = makeBank('savings', 2000);
    book('2026-02-01', 1298, food, 'Einkauf');
    const id = book('2026-01-29', 1298, saving, 'Verkauf');
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned).toMatchObject({ state: 'mark', booking: { id, date: '2026-01-29' } });
  });

  test('Buchung außerhalb von 5 Tagen zählt nicht', () => {
    const bank = makeBank('savings', 2000);
    book('2026-02-07', 1298, income, 'Zins');
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned.state).toBe('missing');
  });
});

describe('Zinsabrechnung: Sätze', () => {
  test('Satzwechsel im Monat: genau eine neue Zeile, Übernahme gilt ab dem Zeitraum', () => {
    const bank = makeBank('savings', 2250);
    const planned = run(bank, [statement('2026-01-31', 1000, {
      periods: [{ from: '2026-01-01', to: '2026-01-16', rateMilli: 2250 }, { from: '2026-01-17', to: '2026-01-31', rateMilli: 2000 }],
      bookedOn: '2026-02-02',
    })])[0]!;
    expect(planned.rates).toEqual([{
      key: `rate|${IBAN_A}|2026-01-17|2026-01-31`, from: '2026-01-17', rateMilli: 2000, appMilli: 2250, state: 'new', choice: 'take',
    }]);
    const result = interestOps(db, [planned], () => bank);
    expect(result.rates).toBe(1);
    history.apply(result.ops);
    const after = getBankAccount(db, bank);
    expect(after.rateChanges).toEqual([{ from: '2026-01-17', rateMilli: 2000 }]);
    expect(rateAt(after, '2026-01-20')).toBe(2000);
    expect(rateAt(after, '2026-02-01')).toBe(2000);
  });

  test('neuer Satz mit Vorgabe keep: Zeile trägt keep, es wird nichts geschrieben', () => {
    const bank = makeBank('savings', 2250);
    const files = [statement('2026-01-31', 1000, { periods: [{ from: '2026-01-01', to: '2026-01-31', rateMilli: 2000 }], bookedOn: '2026-02-02' })];
    const key = `rate|${IBAN_A}|2026-01-01|2026-01-31`;
    const planned = run(bank, files, { decisions: { rates: { [key]: 'keep' } } })[0]!;
    expect(planned.rates).toEqual([{ key, from: '2026-01-01', rateMilli: 2000, appMilli: 2250, state: 'new', choice: 'keep' }]);
    expect(interestOps(db, [planned], () => bank)).toEqual({ ops: [], rates: 0 });
  });

  test('zwei Zeiträume einer Abrechnung: der letzte Satz bleibt', () => {
    const bank = makeBank('savings', 2250);
    const planned = run(bank, [statement('2026-01-31', 1000, {
      periods: [{ from: '2026-01-01', to: '2026-01-16', rateMilli: 2000 }, { from: '2026-01-17', to: '2026-01-31', rateMilli: 2250 }],
      bookedOn: '2026-02-02',
    })])[0]!;
    history.apply(interestOps(db, [planned], () => bank).ops);
    const after = getBankAccount(db, bank);
    expect(after.rateChanges).toEqual([{ from: '2026-01-01', rateMilli: 2000 }, { from: '2026-01-17', rateMilli: 2250 }]);
    expect(rateAt(after, '2026-03-01')).toBe(2250);
  });

  test('eine spätere Änderung bleibt und teilt die Zeitlinie', () => {
    const bank = makeBank('savings', 2250);
    history.apply([{ type: 'setRateChanges', bankAccountId: bank, changes: [{ from: '2026-02-01', rateMilli: 2500 }] }]);
    const planned = run(bank, [statement('2026-01-31', 1000, { periods: [{ from: '2026-01-01', to: '2026-01-31', rateMilli: 2000 }], bookedOn: '2026-02-02' })])[0]!;
    history.apply(interestOps(db, [planned], () => bank).ops);
    expect(getBankAccount(db, bank).rateChanges).toEqual([{ from: '2026-01-01', rateMilli: 2000 }, { from: '2026-02-01', rateMilli: 2500 }]);
  });

  test('zwei Abrechnungen hintereinander mit gleichem Satz ergeben eine Zeile', () => {
    const bank = makeBank('broker_cash', null);
    const plan = run(bank, [
      statement('2026-01-31', 1000, { bookedOn: '2026-02-02' }),
      statement('2026-02-28', 1000, { periods: [{ from: '2026-02-01', to: '2026-02-28', rateMilli: 2000 }], bookedOn: '2026-03-02' }),
    ]);
    expect(plan.map((p) => p.rates.length)).toEqual([1, 0]);
    expect(plan.map((p) => p.firstRate)).toEqual([true, false]);
    expect(interestOps(db, plan, () => bank).rates).toBe(1);
  });

  test('Konflikt: Vorgabe take ersetzt die App-Änderung im Zeitraum, keep lässt sie', () => {
    const bank = makeBank('savings', 2250);
    history.apply([{ type: 'setRateChanges', bankAccountId: bank, changes: [{ from: '2026-01-20', rateMilli: 2500 }] }]);
    const files = [statement('2026-01-31', 1000, { periods: [{ from: '2026-01-01', to: '2026-01-31', rateMilli: 2000 }], bookedOn: '2026-02-02' })];
    const key = `rate|${IBAN_A}|2026-01-01|2026-01-31`;

    const open = run(bank, files)[0]!;
    expect(open.rates).toEqual([{ key, from: '2026-01-01', rateMilli: 2000, appMilli: 2250, state: 'conflict', choice: null }]);
    expect(interestOps(db, [open], () => bank)).toEqual({ ops: [], rates: 0 });

    const keep = run(bank, files, { decisions: { rates: { [key]: 'keep' } } })[0]!;
    expect(keep.rates[0]!.choice).toBe('keep');
    expect(interestOps(db, [keep], () => bank)).toEqual({ ops: [], rates: 0 });

    const take = run(bank, files, { decisions: { rates: { [key]: 'take' } } })[0]!;
    expect(interestOps(db, [take], () => bank)).toEqual({
      ops: [{ type: 'setRateChanges', bankAccountId: bank, changes: [{ from: '2026-01-01', rateMilli: 2000 }] }],
      rates: 1,
    });
  });

  test('Konto ohne Satz: firstRate, Satz und Markierung laufen im selben Batch', () => {
    const bank = makeBank('broker_cash', null);
    const id = book('2026-02-01', 1298, saving, 'Verkauf');
    const planned = run(bank, [statement('2026-01-31', 1298, { bookedOn: '2026-02-01' })])[0]!;
    expect(planned).toMatchObject({ firstRate: true, state: 'mark', mark: true, booking: { id } });
    history.apply(interestOps(db, [planned], () => bank).ops);
    expect(isInterestBearing(getBankAccount(db, bank))).toBe(true);
    expect(interestChoice(db, id).mark).toBe(bank);
  });

  test('Undo stellt die Sätze wieder her', () => {
    const bank = makeBank('savings', 2250);
    const plan = run(bank, [statement('2026-01-31', 1000, {
      periods: [{ from: '2026-01-01', to: '2026-01-16', rateMilli: 2250 }, { from: '2026-01-17', to: '2026-01-31', rateMilli: 2000 }],
      bookedOn: '2026-02-02',
    })]);
    history.apply(interestOps(db, plan, () => bank).ops);
    expect(getBankAccount(db, bank).rateChanges).toHaveLength(1);
    history.undo();
    expect(getBankAccount(db, bank).rateChanges).toEqual([]);
  });

  const period = (from: string, to: string, rateMilli: number) => ({ from, to, rateMilli });
  const may = () => statement('2024-05-31', 4004, { bookedOn: '2024-06-01', periods: [period('2024-05-01', '2024-05-31', 4000)] });
  const june = () => statement('2024-06-30', 4004, {
    bookedOn: '2024-07-01', periods: [period('2024-06-01', '2024-06-16', 4000), period('2024-06-17', '2024-06-30', 3750)],
  });
  const july = () => statement('2024-07-31', 4004, { bookedOn: '2024-08-01', periods: [period('2024-07-01', '2024-07-31', 3750)] });
  const take = (bank: number, files: DocumentFile[]) => history.apply(interestOps(db, run(bank, files), () => bank).ops);

  test.each<[string, (() => DocumentFile)[][]]>([
    ['nur Juni', [[june]]],
    ['Mai und Juni zusammen', [[may, june]]],
    ['Mai und Juni nacheinander', [[may], [june]]],
    ['Juni nach Juli', [[july], [june]]],
  ])('%s: ab dem 17.06. gilt der neue Satz weiter', (_name, imports) => {
    const bank = makeBank('savings', null);
    for (const files of imports) take(bank, files.map((make) => make()));
    const after = getBankAccount(db, bank);
    expect(rateAt(after, '2024-06-16')).toBe(4000);
    expect(rateAt(after, '2024-06-17')).toBe(3750);
    expect(rateAt(after, '2024-08-15')).toBe(3750);
  });

  test('passt der vorherige Satz, gibt es nur die Zeile für den Wechsel', () => {
    const bank = makeBank('savings', 4000);
    const planned = run(bank, [june()])[0]!;
    expect(planned.rates.map((rate) => rate.from)).toEqual(['2024-06-17']);
  });

  test('dieselbe Abrechnung noch einmal ergibt keine Satzzeile', () => {
    const bank = makeBank('savings', null);
    take(bank, [june()]);
    expect(run(bank, [june()])[0]!.rates).toEqual([]);
  });
});
