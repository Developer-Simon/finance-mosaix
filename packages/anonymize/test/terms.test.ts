import { describe, expect, it } from 'vitest';
import { loadAllow } from '../src/allowlist.ts';
import { anonymizeStatement } from '../src/index.ts';
import { anonymizeText, type Context } from '../src/rules.ts';
import { planTerms } from '../src/terms.ts';
import { textPdf } from './helpers.ts';

const KEYS = Array.from({ length: 40 }, (_, i) => String(i).padStart(2, '0').repeat(32));
const run = (lines: string[], key: string, yearShift = 2): string[] => {
  const secrets = { factor: 3, yearShift, key };
  const ctx: Context = { secrets, allow: loadAllow([]), log: new Map(), birthYearMax: 2009, ...planTerms(lines, secrets) };
  return lines.map((line, i) => anonymizeText(line, { ...ctx, bareTerms: ctx.bareTermLines?.get(i) }));
};
const iso = (d: string): string => d.split('.').reverse().join('-');
const plus = (date: string, months: number): string => {
  const [y = 0, m = 0, d = 0] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
};
const dateIn = (s: string): string => iso(/\d{2}\.\d{2}\.\d{4}/.exec(s)![0]);
const numberIn = (s: string): number => Number(/\d+/.exec(s)![0]);

describe('Laufzeit', () => {
  it('würfelt die Laufzeit und rechnet die Fälligkeit passend', () => {
    for (const key of KEYS) {
      const [start, term, end] = run(['Anlagebeginn 31.08.2025', 'Laufzeit 12 Monate', 'Fälligkeit 31.08.2026'], key);
      expect(dateIn(start!)).toBe('2023-08-31');
      expect(numberIn(term!)).not.toBe(12);
      expect(dateIn(end!)).toBe(plus('2023-08-31', numberIn(term!)));
      expect(dateIn(end!)).not.toBe('2026-08-31');
    }
  });
  it('hält Angaben in Jahren und Monaten gleich', () => {
    for (const key of KEYS) {
      const [years, months, dates] = run(['1 Jahr', '12 Monate', '05.03.2025 bis 05.03.2026'], key);
      expect(numberIn(months!)).toBe(numberIn(years!) * 12);
      expect(iso(dates!.slice(-10))).toBe(plus('2023-03-05', numberIn(months!)));
    }
  });
  it('erhält den Abstand, wenn die Fälligkeit auf einen Werktag verschoben ist', () => {
    for (const key of KEYS) {
      const [, term, end] = run(['Beginn 05.03.2025', '6 Monate', 'Ende 08.09.2025'], key);
      const base = plus('2023-03-05', numberIn(term!));
      expect(Date.parse(dateIn(end!)) - Date.parse(base)).toBe(3 * 86_400_000);
    }
  });
  it('rechnet Laufzeiten in Tagen', () => {
    const [, term, end] = run(['Beginn 01.01.2025', 'Laufzeit 90 Tage', 'Ende 01.04.2025'], KEYS[0]!);
    expect(numberIn(term!)).not.toBe(90);
    expect(Date.parse(dateIn(end!)) - Date.parse('2023-01-01')).toBe(numberIn(term!) * 86_400_000);
  });
  it('behält andere Datumsformate bei', () => {
    const out = run(['2025-03-05', '12 Monate', '2026-03-05', '5. März 2026'], KEYS[0]!);
    const end = plus('2023-03-05', numberIn(out[1]!));
    expect(out[2]).toBe(end);
    expect(out[3]).toBe(`5. März ${end.slice(0, 4)}`.replace('März', out[3]!.split(' ')[1]!));
  });
  it('ersetzt eine beschriftete Laufzeit auch ohne Datumspaar', () => {
    expect(numberIn(run(['Laufzeit: 12 Monate'], KEYS[0]!)[0]!)).not.toBe(12);
  });
  it.each([
    [['Laufzeit / Term', '12 Monate / months'], 1],
    [['Laufzeit / Term\tZinssatz', '12 Monate\t2,75 %'], 1],
    [['Laufzeit / Term: 12 M'], 0],
    [['Laufzeit 12M'], 0],
    [['Laufzeit 12 Mon.'], 0],
    [['Laufzeit 12 Mt.'], 0],
    [['Laufzeit (Monate) 12'], 0],
    [['Laufzeit in Monaten / Term in months\t12'], 0],
    [['Laufzeit in Monaten', 'Term in months', '12'], 2],
    [['Zinssatz\tLaufzeit (Monate)', '2,75 %\t12'], 1],
    [['Laufzeit 12'], 0],
    [['Festgeld 12 Monate', 'Beginn 05.03.2025'], 0],
  ])('ersetzt die Laufzeit in %j', (lines, at) => {
    for (const key of KEYS) {
      const out = run(lines, key)[at]!;
      expect(out).not.toMatch(/(?<![\d,])12(?!\d)/);
      expect(out).toMatch(/\d/);
    }
  });
  it('erkennt eine Laufzeit von einem Jahr als Kürzel', () => {
    expect(run(['Term 1Y'], KEYS[0]!)[0]).toMatch(/^Term [2-5]Y$/);
  });
  it('verbirgt die Laufzeit auch, wenn nur Beginn und Fälligkeit genannt sind', () => {
    for (const lines of [
      ['Beginn / Start 05.03.2025', 'Fälligkeit / Maturity 05.03.2026'],
      ['Laufzeit 05.03.2025 - 05.03.2026'],
      ['Beginn', '05.03.2025', 'Fälligkeit', '05.03.2026'],
    ]) {
      for (const key of KEYS) {
        const out = run(lines, key).join(' ');
        expect(out).toContain('05.03.2023');
        expect(out).not.toContain('05.03.2024');
        expect(out).not.toContain('05.03.2026');
      }
    }
  });
  it('lässt kurze Fristen und andere Zahlen stehen', () => {
    const lines = ['14 Tage', '05.03.2025', '19.03.2025', 'Seite 1 / 2'];
    expect(run(lines, KEYS[0]!)).toEqual([expect.stringMatching(/^14 /), '05.03.2023', '19.03.2023', 'Seite 1 / 2']);
  });
  it('behält deutsche und englische Beschriftungen', () => {
    for (const label of ['Laufzeit / Term', 'Fälligkeit / Maturity date', 'Beginn / Start']) {
      expect(run([label], KEYS[0]!)).toEqual([label]);
    }
  });
  it('wirkt im ganzen Ablauf mit PDF', async () => {
    const pdf = await textPdf(['Anlagebeginn 05.03.2025', 'Laufzeit 12 Monate', 'Fälligkeit 05.03.2026']);
    const result = await anonymizeStatement(pdf, { names: [], secrets: { factor: 3, yearShift: 2, key: KEYS[0]! } });
    if (!result.ok) throw new Error('Anonymisierung fehlgeschlagen');
    const months = Number(/Laufzeit (\d+) Monate/.exec(result.layout)![1]);
    expect(months).not.toBe(12);
    expect(dateIn(/Fälligkeit \S+/.exec(result.layout)![0])).toBe(plus('2023-03-05', months));
  });
});
