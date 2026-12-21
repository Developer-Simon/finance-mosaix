import { describe, expect, it } from 'vitest';
import { findLeaks } from '../src/check.ts';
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
  it('findet Namen, die über Item-Grenzen geteilt sind', () => {
    const leaks = findLeaks([page('Mül', 'ler')], { names: ['Erika Müller'], replacements: [] });
    expect(leaks).toEqual([{ kind: 'name', text: 'Müller', page: 1 }]);
  });
  it('findet Originalwerte, die über Item-Grenzen geteilt sind', () => {
    const leaks = findLeaks([page('5048', '343')], { names: [], replacements: [{ kind: 'digits', original: '5048343', replacement: '1234567' }] });
    expect(leaks).toEqual([{ kind: 'original', text: '5048343', page: 1 }]);
  });
  it('findet IBAN ohne Folgewörter mitzuschlucken', () => {
    const leaks = findLeaks([page('IBAN DE89 3704 0044 0532 0130 00 BIC')], {
      names: [],
      replacements: [{ kind: 'iban', original: 'DE89 3704 0044 0532 0130 00', replacement: 'AT00 0000 0000 0000 0000' }],
    });
    expect(leaks).toEqual([{ kind: 'iban', text: 'DE89370400440532013000', page: 1 }]);
  });
  it('meldet Wörter nicht als Teilstring erlaubter Wörter', () => {
    const leaks = findLeaks([page('Ihre aktuellen Girokonto Kontodisposition')], {
      names: [],
      replacements: [{ kind: 'word', original: 'Aktuelle', replacement: 'Xyzuelle' }],
    });
    expect(leaks).toEqual([]);
  });
  it('meldet ein Wort nur als ganzes Wort', () => {
    const leaks = findLeaks([page('Girokonto oder Giro')], {
      names: [],
      replacements: [{ kind: 'word', original: 'Giro', replacement: 'Xyro' }],
    });
    expect(leaks).toEqual([{ kind: 'original', text: 'Giro', page: 1 }]);
  });
  it('meldet ein Wort nicht, das nur über Item-Grenzen zusammengesetzt ist', () => {
    const leaks = findLeaks([page('o', 'der')], {
      names: [],
      replacements: [{ kind: 'word', original: 'oder', replacement: 'Xyzr' }],
    });
    expect(leaks).toEqual([]);
  });
  it('ignoriert kurze Originale, die nur mitten in einem längeren Item vorkommen', () => {
    const leaks = findLeaks([page('AB12cde70311234567')], { names: [], replacements: [{ kind: 'digits', original: '7031', replacement: '1111' }] });
    expect(leaks).toEqual([]);
  });
  it('meldet ein kurzes Original, das als eigenes Item steht', () => {
    const leaks = findLeaks([page('7031')], { names: [], replacements: [{ kind: 'digits', original: '7031', replacement: '1111' }] });
    expect(leaks).toEqual([{ kind: 'original', text: '7031', page: 1 }]);
  });
  it('meldet ein kurzes Original, das über zwei benachbarte Items an den Grenzen liegt', () => {
    const leaks = findLeaks([page('70', '31')], { names: [], replacements: [{ kind: 'digits', original: '7031', replacement: '1111' }] });
    expect(leaks).toEqual([{ kind: 'original', text: '7031', page: 1 }]);
  });
  it('meldet ein Original ab 6 Zeichen auch mitten im Item', () => {
    const leaks = findLeaks([page('x1234567y')], { names: [], replacements: [{ kind: 'digits', original: '1234567', replacement: '2222222' }] });
    expect(leaks).toEqual([{ kind: 'original', text: '1234567', page: 1 }]);
  });
});
