import { describe, expect, it } from 'vitest';
import { anonymizeText, fakeIban, formatAmountLike, ibanIsValid, type Context } from '../src/rules.ts';
import { loadAllow } from '../src/allowlist.ts';

const secrets = { factor: 3, yearShift: 4, key: 'ab'.repeat(32) };
const ctx = (): Context => ({ secrets, allow: loadAllow([]), log: new Map() });

describe('anonymizeText', () => {
  it('behält Beschriftungen der Positivliste', () => {
    expect(anonymizeText('Alter Saldo', ctx())).toBe('Alter Saldo');
    expect(anonymizeText('Buchungstag Vorgang', ctx())).toBe('Buchungstag Vorgang');
  });
  it('ersetzt unbekannte Wörter mit gleicher Länge und Schreibweise', () => {
    const out = anonymizeText('MUSTERMANN, Erika', ctx());
    expect(out).toMatch(/^[A-Z]{10}, [A-Z][a-z]{4}$/);
    expect(out).not.toContain('MUSTERMANN');
    expect(out).not.toContain('Erika');
  });
  it('ersetzt dasselbe Wort gleich, auch über Kontexte mit gleichen Geheimnissen', () => {
    expect(anonymizeText('Mustermann', ctx())).toBe(anonymizeText('Mustermann', ctx()));
    expect(anonymizeText('MUSTERMANN', ctx()).toLowerCase()).toBe(anonymizeText('mustermann', ctx()).toLowerCase());
  });
  it('lässt Wörter mit höchstens 2 Buchstaben stehen', () => {
    expect(anonymizeText('zu an', ctx())).toBe('zu an');
  });
  it('ersetzt Umlaut-Wörter', () => {
    expect(anonymizeText('Müller', ctx())).not.toContain('Müller');
  });
  it('skaliert Beträge, verschiebt Daten und ersetzt nichts doppelt', () => {
    expect(anonymizeText('09.12.2025 +1.000,00', ctx())).toBe('09.12.2021 +3.000,00');
  });
  it('ersetzt lange Ziffernfolgen und Ziffergruppen ziffernweise', () => {
    const out = anonymizeText('Kundennummer: 977 5048343', ctx());
    expect(out).toMatch(/^Kundennummer: \d{3} \d{7}$/);
    expect(out).not.toContain('5048343');
    expect(anonymizeText('Seite 2', ctx())).toBe('Seite 2');
  });
  it('ersetzt gemischte Codes zeichenklassengleich', () => {
    const out = anonymizeText('5N2C21XL2N8R', ctx());
    expect(out).toMatch(/^\d[A-Z]\d[A-Z]\d\d[A-Z][A-Z]\d[A-Z]\d[A-Z]$/);
    expect(out).not.toBe('5N2C21XL2N8R');
  });
  it('ersetzt E-Mail-Adressen', () => {
    expect(anonymizeText('erika.mustermann@example.com', ctx())).toMatch(/^user\d+@example\.org$/);
  });
  it('protokolliert jede Ersetzung', () => {
    const c = ctx();
    anonymizeText('Mustermann', c);
    expect([...c.log.values()]).toContainEqual(expect.objectContaining({ kind: 'word', original: 'Mustermann' }));
  });
  it('erkennt E-Mail-Adressen mit Unicode-Buchstaben im Lokalteil', () => {
    expect(anonymizeText('Müller@firma.de', ctx())).toMatch(/^user\d+@example\.org$/);
  });
  it('verbindet Ziffern nicht über ein folgendes Datum', () => {
    expect(anonymizeText('Ref 123456 01.02.2026', ctx())).toMatch(/^Ref \d{6} 01\.02\.2022$/);
  });
  it('ersetzt Wörter mit akzentuierten Buchstaben vollständig', () => {
    const joseOut = anonymizeText('José', ctx());
    expect(joseOut).toMatch(/^[A-Z][a-z]{3}$/);
    const zoeOut = anonymizeText('Zoë', ctx());
    expect(zoeOut).toMatch(/^[A-Z][a-z]{2}$/);
    expect(zoeOut).not.toContain('ë');
  });
  it('behält Umlaut-Beschriftungen aus der Positivliste', () => {
    expect(anonymizeText('Übersicht Kontoübersicht', ctx())).toBe('Übersicht Kontoübersicht');
  });
  it('behält Übertrag (Positivliste)', () => {
    expect(anonymizeText('Übertrag', ctx())).toBe('Übertrag');
  });
});

describe('formatAmountLike', () => {
  it.each([
    ['+1.000,00', -250, '-2,50'],
    ['+1,00', 123456, '+1.234,56'],
    ['-5,00', 700, '+7,00'],
    ['5,00-', -700, '7,00-'],
    ['0,00', 0, '0,00'],
    ['−1,00', -100, '−1,00'],
  ])('formatAmountLike(%s, %i) → %s', (orig, cents, expected) => {
    expect(formatAmountLike(orig, cents)).toBe(expected);
  });
});

describe('fakeIban', () => {
  it('behält Land, Format und Bankleitzahl, ist gültig und deterministisch', () => {
    const iban = 'DE89 3704 0044 0532 0130 00';
    const out = fakeIban(iban, ctx());
    expect(out).toMatch(/^DE\d\d 3704 0044 \d{4} \d{4} \d\d$/);
    expect(out).not.toBe(iban);
    expect(ibanIsValid(out)).toBe(true);
    expect(fakeIban(iban, ctx())).toBe(out);
  });
  it('wird in Fließtext erkannt', () => {
    expect(anonymizeText('IBAN DE89370400440532013000', ctx())).toMatch(/^IBAN DE\d{2}37040044\d{10}$/);
  });
});
