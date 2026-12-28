import { expect, test } from 'vitest';
import { Anonymizer } from '../src/assistant/anonymizer';

// Betrag aus der Anzeige zurück in Cent.
const cents = (text: string): number => Math.round(Number(text) * 100);

test('gleiche Gegenpartei in Schreibvarianten bekommt ein Kürzel', () => {
  const a = new Anonymizer();
  expect(a.name('REWE SAGT DANKE 123456')).toBe('Name 1');
  expect(a.name('Rewe sagt Danke')).toBe('Name 1');
});

test('leerer Text ergibt null, eine Ziffernfolge ein Kürzel', () => {
  const a = new Anonymizer();
  expect(a.name('  ')).toBeNull();
  expect(a.name('4711')).toBe('Name 1');
});

test('nach Konto Z folgt Konto AA', () => {
  const a = new Anonymizer();
  const names: string[] = [];
  for (let id = 1; id <= 27; id++) names.push(a.account(id, `Konto ${id}`));
  expect(names[25]).toBe('Konto Z');
  expect(names[26]).toBe('Konto AA');
});

test('gleiche Buchungs-Id behält das Kürzel und nennt das neue Datum', () => {
  const a = new Anonymizer();
  const first = a.booking({ id: 1, date: '2026-06-02', cents: -5000, name: 'REWE' });
  const second = a.booking({ id: 1, date: '2026-06-03', cents: -5000, name: 'REWE' });
  expect(second).toBe(first);
  expect(a.resolve(`[${second}]`)).toEqual({
    [`[${second}]`]: { type: 'booking', date: '2026-06-03', cents: -5000, name: 'REWE' },
  });
});

test('Betrag ohne Verschleierung', () => {
  const a = new Anonymizer();
  expect(a.amount(-5000, false)).toBe('-50.00');
});

test('verschleierte Beträge heben sich auf, gleiche Beträge bleiben gleich', () => {
  const a = new Anonymizer(() => 0.5);
  a.lock(true);
  const f = cents(a.amount(1, true));
  expect(f % 10).not.toBe(0);
  expect(a.amount(1999, true)).toBe(a.amount(1999, true));
  const sum = [1999, 1, -2000].reduce((s, c) => s + cents(a.amount(c, true)), 0);
  expect(sum).toBe(0);
});

test('resolve liefert echte Cent, der Anzeigewert 0.01 fehlt bei Faktor', () => {
  const a = new Anonymizer(() => 0.5);
  a.lock(true);
  const shown = a.amount(1999, true);
  const result = a.resolve(`[${shown}] [${a.amount(1, true)}] [0.01]`);
  expect(result[`[${shown}]`]).toEqual({ type: 'amount', cents: 1999 });
  expect(result['[0.01]']).toBeUndefined();
});

test('resolve nennt nur bekannte Kürzel, unbekannte Namen fehlen', () => {
  const a = new Anonymizer();
  const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota', 'Kappa', 'Lambda', 'Mu'];
  for (const n of names) a.name(n);
  const result = a.resolve('[Name 1] [Name 12] [Name 99]');
  expect(Object.keys(result)).toEqual(['[Name 1]', '[Name 12]']);
});

test('outgoing ersetzt bekannte Namen ganz als Wort', () => {
  const a = new Anonymizer();
  a.name('rewe');
  expect(a.outgoing('Ist rewe doppelt? Prewett nicht.', false)).toBe('Ist [Name 1] doppelt? Prewett nicht.');
});

test('Sonderzeichen im Namen werfen nicht und kommen unverändert zurück', () => {
  const a = new Anonymizer();
  const name = 'A$& (b1) [b1]';
  a.name(name);
  expect(() => a.outgoing(name, false)).not.toThrow();
  expect(a.outgoing(name, false)).toBe('[Name 1]');
  expect(a.resolve('[Name 1]')).toEqual({ '[Name 1]': { type: 'name', text: name } });
});

test('mit Verschleierung bleibt ein Datum, nur der Betrag wird ersetzt', () => {
  const a = new Anonymizer();
  expect(a.outgoing('50,00 am 02.06. und 02.06.2026', true)).toBe('[amount] am 02.06. und 02.06.2026');
});

test('lock wirkt nur beim ersten Aufruf', () => {
  const a = new Anonymizer();
  a.lock(true);
  a.lock(false);
  expect(a.used).toBe(true);
  expect(a.obscured).toBe(true);
});

test('ein Komma-Betrag am Satzende wird ersetzt, ein Datum bleibt', () => {
  const a = new Anonymizer();
  expect(a.outgoing('Es fehlen 50,00.', true)).toBe('Es fehlen [amount].');
  expect(a.outgoing('Es fehlen 1.234,56.', true)).toBe('Es fehlen [amount].');
  expect(a.outgoing('Stand 02.06.', true)).toBe('Stand 02.06.');
});
