import { describe, expect, it } from 'vitest';
import { findLeaks } from '../check.ts';
const page = (...strs: string[]) => ({ width: 595, height: 842, items: strs.map((str, i) => ({ str, x: 10, y: 800 - i * 12, fontSize: 9, width: 50 })) });

describe('findLeaks', () => {
  it('findet Namen ohne Rücksicht auf Groß-/Kleinschreibung und Umlaut-Schreibweise', () => {
    const leaks = findLeaks([page('Herrn ERIKA MUELLER', 'ok')], { names: ['Erika Müller'], replacements: [] });
    expect(leaks.map((l) => l.kind)).toEqual(['name', 'name']);
    expect(leaks[0]!.page).toBe(1);
  });
  it('findet stehengebliebene Originalwerte ab 4 Zeichen', () => {
    const leaks = findLeaks([page('Ref 5048343')], { names: [], replacements: [{ kind: 'digits', original: '5048343', replacement: '1234567' }] });
    expect(leaks).toEqual([{ kind: 'original', text: '5048343', page: 1 }]);
  });
  it('meldet E-Mail-Adressen außer @example.org und ungültige IBAN-Muster nicht doppelt', () => {
    const leaks = findLeaks([page('a@b.de', 'user7@example.org')], { names: [], replacements: [] });
    expect(leaks).toEqual([{ kind: 'email', text: 'a@b.de', page: 1 }]);
  });
  it('meldet nichts bei sauberer Seite', () => {
    expect(findLeaks([page('Alter Saldo', '+3.000,00')], { names: ['Erika Müller'], replacements: [] })).toEqual([]);
  });
});
