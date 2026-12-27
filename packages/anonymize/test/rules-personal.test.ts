import { describe, expect, it } from 'vitest';
import { loadAllow } from '../src/allowlist.ts';
import { findLeaks } from '../src/check.ts';
import { anonymizeText, type Context } from '../src/rules.ts';

const secrets = { factor: 3, yearShift: 4, key: 'ab'.repeat(32) };
const ctx = (extra: Partial<Context> = {}): Context => ({ secrets, allow: loadAllow([]), log: new Map(), ...extra });
const OLD = { birthYearMax: 2009 };

describe('Geburtsdatum', () => {
  it.each([
    ['17.04.1985', /^\d{2}\.\d{2}\.\d{4}$/],
    ['17.04.85', /^\d{2}\.\d{2}\.\d{2}$/],
    ['7.4.1985', /^\d{1,2}\.\d{1,2}\.\d{4}$/],
    ['17.04. 1985', /^\d{2}\.\d{2}\. \d{4}$/],
    ['1985-04-17', /^\d{4}-\d{2}-\d{2}$/],
    ['17/04/1985', /^\d{2}\/\d{2}\/\d{4}$/],
    ['17-04-1985', /^\d{2}-\d{2}-\d{4}$/],
    ['17. April 1985', /^\d{2}\. \p{L}+ \d{4}$/u],
  ])('ersetzt Tag, Monat und Jahr von %s ohne Beschriftung', (date, shape) => {
    const out = anonymizeText(date, ctx(OLD));
    expect(out).toMatch(shape);
    const parts = date.match(/\d+|\p{L}{3,}/gu)!;
    const fake = out.match(/\d+|\p{L}{3,}/gu)!;
    parts.forEach((part, i) => expect(fake[i]).not.toBe(part));
  });
  it('erkennt ein Geburtsdatum an der Beschriftung, auch bei jungen Personen', () => {
    for (const label of ['Geburtsdatum:', 'geboren am', 'geb.', 'Date of birth']) {
      expect(anonymizeText(`${label} 17.04.2015`, ctx(OLD))).not.toMatch(/17\.|\.04\./);
    }
  });
  it('lässt Tag und Monat anderer Daten stehen', () => {
    expect(anonymizeText('17.04.2025', ctx(OLD))).toBe('17.04.2021');
    expect(anonymizeText('17.04.25', ctx(OLD))).toBe('17.04.21');
    expect(anonymizeText('1 12.04. 5', ctx(OLD))).toBe('1 12.04. 5');
    expect(anonymizeText('1 12.04. ', ctx(OLD))).toBe('1 12.04. ');
    expect(anonymizeText('2025-04-17', ctx(OLD))).toBe('2021-04-17');
    expect(anonymizeText('Zeitraum 01.03.2025-31.03.2025', ctx(OLD))).toBe('Zeitraum 01.03.2021-31.03.2021');
  });
  it('ersetzt dasselbe Datum immer gleich und protokolliert es für den Leck-Test', () => {
    const c = ctx(OLD);
    expect(anonymizeText('17.04.1985', c)).toBe(anonymizeText('17.04.1985', c));
    const item = { str: '17.04.1985', x: 0, y: 0, width: 10, fontSize: 10 };
    const page = { width: 100, height: 100, items: [item] } as never;
    expect(findLeaks([page], { names: [], replacements: [...c.log.values()] })).toHaveLength(1);
  });
});

describe('Kennungen mit Trennzeichen', () => {
  it.each(['BAC_111_222_333_444', 'FDA_111_222_333', 'FDA_1234567', 'FDA_123', 'ABC-123-456', '123-456-789', '12/3456/78', 'A1_B2_333'])(
    'ersetzt jede Gruppe von %s und behält die Form', (id) => {
      const out = anonymizeText(`Nr ${id}.`, ctx());
      const shape = (s: string) => s.replace(/\d/g, '0').replace(/[A-Z]/g, 'A');
      expect(shape(out)).toBe(shape(`Nr ${id}.`));
      const body = out.slice(3, -1).split(/[_\-/]/);
      id.split(/[_\-/]/).filter((g) => g.length >= 3).forEach((g) => expect(body).not.toContain(g));
    },
  );
  it('lässt Beträge, Zeiträume und Seitenzahlen unberührt', () => {
    expect(anonymizeText('Seite 1/2', ctx())).toBe('Seite 1/2');
    expect(anonymizeText('03/2025', ctx())).toBe('03/2021');
    expect(anonymizeText('2024/2025', ctx())).toBe('2020/2021');
    expect(anonymizeText('EUR-1000,00', ctx())).toBe('EUR-3000,00');
    expect(anonymizeText('Konto-Auszug', ctx())).toBe('Konto-Auszug');
  });
  it('behält Beschriftungen der Positivliste in einer Kennung', () => {
    expect(anonymizeText('Konto-123456', ctx())).toMatch(/^Konto-(?!123456)\d{6}$/);
  });
});

describe('Zinssätze', () => {
  it.each(['2,75 %', '2.75 %', '2,75%', '2,750 %', '3 %', '3,1 % p.a.', '2,75\t%', '2,75 Prozent', '2,75 p.a.'])(
    'ersetzt %s unabhängig vom Betragsfaktor und behält die Form', (rate) => {
      const number = /^[\d.,]+/;
      for (const factor of [3, 9]) {
        const out = anonymizeText(`Zinssatz ${rate}`, ctx({ secrets: { ...secrets, factor } }));
        const value = number.exec(out.slice('Zinssatz '.length))![0];
        expect(value).not.toBe(number.exec(rate)![0]);
        expect(value.replace(/\d/g, '0')).toBe(number.exec(rate)![0].replace(/\d/g, '0'));
        expect(out).toBe(anonymizeText(`Zinssatz ${rate}`, ctx({ secrets: { ...secrets, factor: 5 } })));
      }
    },
  );
  it('ändert Beträge weiter über den Faktor', () => {
    expect(anonymizeText('Anlagebetrag 100,00 EUR', ctx())).toBe('Anlagebetrag 300,00 EUR');
  });
});
