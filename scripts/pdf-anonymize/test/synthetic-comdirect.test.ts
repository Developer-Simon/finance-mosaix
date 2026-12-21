import { describe, expect, it } from 'vitest';
import { computeOverrides } from '@mosaix/anonymize/amounts';
import { groupLines } from '@mosaix/anonymize/lines';
import { findProfile } from '@mosaix/anonymize/profiles/index';
import { formatCents, type Fixture } from '../synthetic/core.ts';
import { buildComdirect, COMDIRECT_APRIL, COMDIRECT_MARCH, COMDIRECT_MAY } from '../synthetic/comdirect.ts';

const linesOf = (f: Fixture) => f.pages.flatMap((p, i) => groupLines(p, i + 1));
const KEY = 'ab'.repeat(32);

describe('comdirect-Fixture', () => {
  it('enthält Köpfe, Seitenumbruch und den großen Umsatz', async () => {
    const f = await buildComdirect('march', 'ok');
    expect(f.pages.length).toBe(4);
    expect(f.layout).toContain('Kontoübersicht');
    expect(f.layout).toContain('125.000,00');
    expect(f.layout.match(/Buchungstag/g)).toHaveLength(3); // Girokonto, Fortsetzung, Tagesgeld
  });
  it('wird vom Profil erkannt, die Salden gehen auf', async () => {
    for (const which of ['march', 'april', 'may'] as const) {
      const lines = linesOf(await buildComdirect(which, 'ok'));
      const profile = findProfile(lines);
      expect(profile?.id).toBe('comdirect');
      expect(() => computeOverrides(profile!.plan(lines), KEY, new Map())).not.toThrow();
    }
  });
  it('April beginnt mit dem Endsaldo von März', async () => {
    const lines = linesOf(await buildComdirect('april', 'ok'));
    const plan = findProfile(lines)!.plan(lines);
    expect(plan.sections[0]!.opening.cents).toBe(COMDIRECT_MARCH.closingCents);
    expect(COMDIRECT_APRIL.openingCents).toBe(COMDIRECT_MARCH.closingCents);
  });
  it('Mai beginnt mit dem Endsaldo von April, Endsaldo Giro 499.840 Cent', async () => {
    const lines = linesOf(await buildComdirect('may', 'ok'));
    const plan = findProfile(lines)!.plan(lines);
    expect(plan.sections[0]!.opening.cents).toBe(COMDIRECT_APRIL.closingCents);
    expect(COMDIRECT_MAY.openingCents).toBe(COMDIRECT_APRIL.closingCents);
    expect(COMDIRECT_MAY.closingCents).toBe(499840);
  });
  it('Girokonto: Endsaldo = Anfang + Umsätze, im PDF gedruckt', async () => {
    const f = await buildComdirect('march', 'ok');
    const sum = COMDIRECT_MARCH.txns.reduce((a, t) => a + t.cents, 0);
    expect(COMDIRECT_MARCH.closingCents).toBe(COMDIRECT_MARCH.openingCents + sum);
    expect(f.layout).toContain(formatCents(COMDIRECT_MARCH.closingCents, { sign: 'always' }));
  });
  it('balance-error: das Profil lehnt die Saldenkette ab', async () => {
    const lines = linesOf(await buildComdirect('march', 'balance-error'));
    expect(() => computeOverrides(findProfile(lines)!.plan(lines), KEY, new Map())).toThrow(
      'Saldenkette des Originals geht nicht auf: Girokonto',
    );
  });
  it('truncated: ohne Endsaldo, das Profil wirft', async () => {
    const f = await buildComdirect('march', 'truncated');
    expect(f.pages).toHaveLength(2);
    const lines = linesOf(f);
    expect(() => findProfile(lines)!.plan(lines)).toThrow();
  });
  it('ist deterministisch', async () => {
    const a = await buildComdirect('april', 'ok');
    const b = await buildComdirect('april', 'ok');
    expect(Buffer.from(a.pdf).equals(Buffer.from(b.pdf))).toBe(true);
  });
});
