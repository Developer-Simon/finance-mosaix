import { expect, test } from 'vitest';
import { containsWords, displayName, normalizeParty } from '../src/suggestions/normalize';

// Schlüssel (Vergleichsform) und Anzeigename für typische Gegenparteien, auch mit Präfixen, Rechtsformen und Datumsteilen.
test.each([
  ['REWE Markt GmbH 4711', 'REWE MARKT', 'REWE Markt'],
  ['Beispiel GmbH Gehalt 03/2025', 'BEISPIEL GEHALT', 'Beispiel Gehalt'],
  ['PayPal *Musterladen', 'MUSTERLADEN', 'Musterladen'],
  ['SumUp  *Café Muster', 'CAFE MUSTER', 'Café Muster'],
  ['GC RE Musterverein e.V.', 'MUSTERVEREIN', 'Musterverein'],
  ['Musterverein e. V.', 'MUSTERVEREIN', 'Musterverein'],
  ['Stadtwerke Musterhaus Abschlag März 2025', 'STADTWERKE MUSTERHAUS ABSCHLAG', 'Stadtwerke Musterhaus Abschlag'],
  ['Müller & Söhne KG', 'MUELLER SOEHNE', 'Müller & Söhne'],
  ['Muster GmbH & Co. KG', 'MUSTER', 'Muster'],
  ['STADTWERKE BERLIN AG', 'STADTWERKE BERLIN', 'Stadtwerke Berlin'],
  ['1&1 Telecom GmbH', 'TELECOM', '1&1 Telecom'],
  ['O2 Telefonica', 'O2 TELEFONICA', 'O2 Telefonica'],
  ['TEST000101', '', 'TEST000101'],
  ['', '', ''],
])('%s', (raw, key, shown) => {
  expect(normalizeParty(raw)).toBe(key);
  expect(displayName(raw)).toBe(shown);
});

// Umlaute und ihre Umschreibung ergeben denselben Schlüssel.
test('umlauts and their spelling are equal', () => {
  expect(normalizeParty('Müller Söhne')).toBe(normalizeParty('MUELLER SOEHNE'));
});

// Nur ganze Wörter zählen, Teilwörter und leere Suchwörter nicht.
test('only whole words match', () => {
  expect(containsWords('BREWER SHOP', 'REWE')).toBe(false);
  expect(containsWords('REWE MARKT', 'REWE')).toBe(true);
  expect(containsWords('REWE', '')).toBe(false);
});
