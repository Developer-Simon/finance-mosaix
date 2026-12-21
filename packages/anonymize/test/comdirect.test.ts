import { describe, expect, it } from 'vitest';
import type { AmountRef } from '../src/amounts.ts';
import { groupLines } from '../src/lines.ts';
import { comdirect } from '../src/profiles/comdirect.ts';
import { findProfile } from '../src/profiles/index.ts';
import type { Line } from '../src/types.ts';

// Ein Item pro Wort, wie comdirect: [x, str]; Breite = 5 pt je Zeichen, Schrift 8 pt.
const row = (y: number, ...parts: [number, string][]) => parts.map(([x, str]) => ({ str, x, y, fontSize: 8, width: str.length * 5 }));
const page = (...items: ReturnType<typeof row>[]) => ({ width: 595, height: 842, items: items.flat() });
// Betrag rechtsbündig: x=480, Breite 40, rechte Kante 520.
const amt = (y: number, str: string): ReturnType<typeof row> => [{ str, x: 480, y, fontSize: 8, width: 40 }];
const header = (y: number) => row(y, [60, 'Buchungstag'], [150, 'Vorgang'], [500, 'Ausgang'], [500, 'Eingang']);
// Erfundene Zwischenzeile zwischen Kopfzeile und "Alter Saldo".
const gap = (y: number) => row(y, [60, 'Valuta Text Betrag']);

// Dokument mit zwei Seiten. withGap schiebt je Abschnitt eine Zwischenzeile zwischen Kopf und "Alter Saldo".
function document(withGap: boolean): Line[] {
  const g = (y: number) => (withGap ? [gap(y)] : []);
  const page1 = page(
    row(800, [60, 'comdirect']),
    row(780, [60, 'Finanzreport Nr. 3 per 01.04.2025']),
    row(760, [60, 'Kontoübersicht']),
    row(740, [60, 'Ihre aktuellen Salden … Saldo in']),
    [...row(720, [60, 'Girokonto'], [200, 'DE12'], [240, '3456'], [280, '7890']), ...amt(720, '+1.150,00')],
    [...row(700, [60, 'Tagesgeld PLUS-Konto']), ...amt(700, '+0,00')],
    [...row(680, [60, 'Depot']), ...amt(680, '+300,00')],
    [...row(660, [60, 'Gesamtsaldo 01.04.2025']), ...amt(660, '+1.450,00')],
    row(640, [60, 'Girokonto'], [200, 'Dispositionskredit 0 EUR']),
    header(620),
    ...g(610),
    [...row(600, [60, 'Alter Saldo 01.03.2025']), ...amt(600, '+1.000,00')],
    [...row(580, [60, '05.03.2025 Lastschrift / Firma'], [300, '11/2025 175,88']), ...amt(580, '-175,88')],
    row(560, [60, '05.03.2025 Belastung']),
  );
  const page2 = page(
    header(800),
    [...row(780, [60, '20.03.2025 Übertrag / Firma']), ...amt(780, '+325,88')],
    [...row(760, [60, 'Neuer Saldo 01.04.2025']), ...amt(760, '+1.150,00')],
    row(740, [60, 'Tagesgeld PLUS-Konto']),
    header(720),
    ...g(710),
    [...row(700, [60, 'Alter Saldo 01.03.2025']), ...amt(700, '+0,00')],
    [...row(680, [60, 'Neuer Saldo 01.04.2025']), ...amt(680, '+0,00')],
  );
  return [...groupLines(page1, 1), ...groupLines(page2, 2)];
}

const lines = document(false);
const at = (ref: AmountRef) => lines[ref.line]!.text.slice(ref.start);

describe('comdirect profile', () => {
  it('erkennt das Profil nur, wenn comdirect im Dokument steht', () => {
    expect(findProfile(lines)?.id).toBe('comdirect');
    const other = groupLines(page(row(700, [60, 'Kontoauszug'])), 1);
    expect(findProfile(other)).toBeUndefined();
  });

  it('liefert zwei Abschnitte über beide Seiten', () => {
    const plan = comdirect.plan(lines);
    expect(plan.sections.map((s) => s.account)).toEqual(['Girokonto', 'Tagesgeld PLUS-Konto']);
  });

  it('liest Salden und Umsätze des Girokontos ohne Doppelzählung', () => {
    const giro = comdirect.plan(lines).sections[0]!;
    expect(giro.opening.cents).toBe(100000);
    expect(giro.transactions.map((t) => t.cents)).toEqual([-17588, 32588]);
    expect(giro.closing.cents).toBe(115000);
    expect(at(giro.opening)).toMatch(/^\+1\.000,00/);
    expect(at(giro.transactions[0]!)).toMatch(/^-175,88/);
    expect(at(giro.transactions[1]!)).toMatch(/^\+325,88/);
    expect(at(giro.closing)).toMatch(/^\+1\.150,00/);
  });

  it('liest die Übersicht und den Gesamtsaldo', () => {
    const plan = comdirect.plan(lines);
    expect(plan.overview.map((o) => [o.account, o.ref.cents])).toEqual([
      ['Girokonto', 115000],
      ['Tagesgeld PLUS-Konto', 0],
      ['Depot', 30000],
    ]);
    expect(plan.total?.cents).toBe(145000);
    expect(at(plan.overview[0]!.ref)).toMatch(/^\+1\.150,00/);
    expect(at(plan.total!)).toMatch(/^\+1\.450,00/);
  });

  it('sortiert nach dem Datum des ersten Alter Saldo', () => {
    expect(comdirect.sortKey(lines)).toBe('2025-03-01');
  });

  it('bleibt gleich, wenn eine Zwischenzeile vor Alter Saldo steht', () => {
    const plain = comdirect.plan(lines);
    const gapped = comdirect.plan(document(true));
    const view = (p: typeof plain) => ({
      accounts: p.sections.map((s) => s.account),
      sections: p.sections.map((s) => [s.opening.cents, s.transactions.map((t) => t.cents), s.closing.cents]),
      overview: p.overview.map((o) => [o.account, o.ref.cents]),
      total: p.total?.cents,
    });
    expect(view(gapped)).toEqual(view(plain));
  });

  it('öffnet einen Abschnitt ohne Umsätze mit Zwischenzeile vor Alter Saldo', () => {
    const doc = groupLines(
      page(
        row(800, [60, 'comdirect']),
        row(780, [60, 'Finanzreport Nr. 4 per 01.05.2025']),
        row(760, [60, 'Girokonto']),
        header(740),
        gap(730),
        [...row(720, [60, 'Alter Saldo 01.04.2025']), ...amt(720, '+1,00')],
        [...row(700, [60, 'Neuer Saldo 01.05.2025']), ...amt(700, '+1,00')],
      ),
      1,
    );
    const plan = comdirect.plan(doc);
    expect(plan.sections).toHaveLength(1);
    expect(plan.sections[0]!.account).toBe('Girokonto');
    expect(plan.sections[0]!.transactions).toEqual([]);
    expect(plan.sections[0]!.opening.cents).toBe(100);
    expect(plan.sections[0]!.closing.cents).toBe(100);
  });
});
