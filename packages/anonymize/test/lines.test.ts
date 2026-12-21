import { describe, expect, it } from 'vitest';
import { anonymizeLine, groupLines } from '../src/lines.ts';
import { ibanIsValid, type Context } from '../src/rules.ts';
import { loadAllow } from '../src/allowlist.ts';

const ctx = (): Context => ({ secrets: { factor: 3, yearShift: 4, key: 'ab'.repeat(32) }, allow: loadAllow([]), log: new Map() });
// Ein Item pro Wort, wie comdirect: [x, str]; Breite = 5 pt je Zeichen, Schrift 8 pt.
const row = (y: number, ...parts: [number, string][]) => parts.map(([x, str]) => ({ str, x, y, fontSize: 8, width: str.length * 5 }));
const page = (...items: ReturnType<typeof row>[]) => ({ width: 595, height: 842, items: items.flat() });

describe('groupLines', () => {
  it('verbindet Wörter mit Leerzeichen und Spalten mit Tab', () => {
    const [line] = groupLines(page(row(700, [60, 'Alter'], [90, 'Saldo'], [400, '+1,00'])), 1);
    expect(line!.text).toBe('Alter Saldo\t+1,00');
    expect(line!.starts).toEqual([0, 6, 12]);
    expect(line!.page).toBe(1);
  });
  it('macht aus breiten Leerzeichen-Items einen Tab', () => {
    const items = [...row(700, [60, 'Girokonto']), { str: ' ', x: 105, y: 700, fontSize: 8, width: 20 }, ...row(700, [126, 'Depot'])];
    expect(groupLines({ width: 595, height: 842, items }, 1)[0]!.text).toBe('Girokonto\tDepot');
  });
});

describe('anonymizeLine', () => {
  it('erkennt eine IBAN über mehrere Items und verteilt sie längengleich zurück', () => {
    const parts: [number, string][] = [[60, 'DE89'], [85, '3704'], [110, '0044'], [135, '0532'], [160, '0130'], [185, '00']];
    const [line] = groupLines(page(row(700, ...parts)), 1);
    const out = anonymizeLine(line!, ctx());
    expect(out.map((i) => i.str.length)).toEqual([4, 4, 4, 4, 4, 2]);
    const joined = out.map((i) => i.str).join(' ');
    expect(joined).toMatch(/^DE\d\d 3704 0044 \d{4} \d{4} \d\d$/);
    expect(ibanIsValid(joined)).toBe(true);
  });
  it('ersetzt Ziffergruppen über Items hinweg', () => {
    const [line] = groupLines(page(row(700, [60, 'Kundennummer'], [130, '123'], [150, '4567890'])), 1);
    const out = anonymizeLine(line!, ctx());
    expect(out[1]!.str).toMatch(/^\d{3}$/);
    expect(out[1]!.str + out[2]!.str).not.toBe('1234567890');
  });
  it('verbindet keine Zahlen über einen Spaltenabstand', () => {
    const [line] = groupLines(page(row(700, [60, '12'], [400, '345'])), 1);
    expect(anonymizeLine(line!, ctx()).map((i) => i.str)).toEqual(['12', '345']);
  });
  it('lässt Leerzeichen-Items unverändert', () => {
    const items = [...row(700, [60, 'Girokonto']), { str: ' ', x: 105, y: 700, fontSize: 8, width: 20 }];
    expect(anonymizeLine(groupLines({ width: 595, height: 842, items }, 1)[0]!, ctx())[1]!.str).toBe(' ');
  });
});
