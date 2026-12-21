import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { anonymizeStatement, newSecrets } from '../src/index.ts';
import { extractPages } from '../src/extract.ts';
import { blankPdf, textPdf } from './helpers.ts';

const SAMPLE = ['Erika Mustermann', 'IBAN DE89 3704 0044 0532 0130 00', 'Lastschrift -23,40 am 03.03.2026'];
// Feste Schlüssel für Tests, die genau einen Lauf ohne Wiederholung erwarten.
const FIXED = { factor: 5, yearShift: 3, key: 'ab'.repeat(32) };
const FIXTURE = fileURLToPath(
  new URL('../../core/test/fixtures/statements/comdirect/finanzreport-2025-03-ok.pdf', import.meta.url),
);

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pages = await extractPages(new Uint8Array(bytes));
  return pages.flatMap((page) => page.items.map((item) => item.str)).join(' ');
}

describe('anonymizeStatement', () => {
  it('liefert ein anonymisiertes PDF ohne Profil', async () => {
    const result = await anonymizeStatement(await textPdf(SAMPLE), { names: ['Mustermann'] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profile).toBeUndefined();
    expect(result.replacements).toBeGreaterThan(0);
    expect(await pdfText(result.pdf)).not.toContain('Mustermann');
    expect(await pdfText(result.pdf)).not.toContain('DE89 3704 0044 0532 0130 00');
    expect(result.layout).not.toContain('Mustermann');
    expect(result.layout).not.toContain('DE89 3704 0044 0532 0130 00');
    expect(result.layout).toContain('Lastschrift');
  });

  it('erkennt das comdirect-Profil', async () => {
    const result = await anonymizeStatement(await readFile(FIXTURE), { names: [], secrets: FIXED });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profile).toBe('comdirect');
  });

  it('meldet ein Leck, wenn ein Name auf der Positivliste steht', async () => {
    const result = await anonymizeStatement(await textPdf(SAMPLE), {
      names: ['Mustermann'],
      allow: new Set(['mustermann']),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('leak');
    if (result.reason !== 'leak') return;
    expect(result.leaks).toBeGreaterThanOrEqual(1);
    expect(result.report).toContain('Mustermann');
    expect('pdf' in result).toBe(false);
  });

  it('viele Läufe ohne falschen Alarm', async () => {
    const pdf = await readFile(FIXTURE);
    for (let i = 0; i < 30; i++) {
      const result = await anonymizeStatement(pdf, { names: [] });
      expect(result.ok, `Lauf ${i}`).toBe(true);
    }
  });

  it('wiederholt bei festen secrets nicht und meldet das Leck jedes Mal gleich', async () => {
    const opts = { names: ['Mustermann'], allow: new Set(['mustermann']), secrets: newSecrets() };
    const pdf = await textPdf(SAMPLE);
    const a = await anonymizeStatement(pdf, opts);
    const b = await anonymizeStatement(pdf, opts);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    if (a.ok || b.ok || a.reason !== 'leak' || b.reason !== 'leak') return;
    expect(a.leaks).toBe(b.leaks);
  });

  it('meldet no-text für eine Seite ohne Text', async () => {
    const result = await anonymizeStatement(await blankPdf(), { names: [] });
    expect(result).toEqual({ ok: false, reason: 'no-text' });
  });

  it('meldet unreadable für keine PDF-Bytes', async () => {
    const text = new TextEncoder().encode('kein pdf');
    expect(await anonymizeStatement(text, { names: [] })).toEqual({ ok: false, reason: 'unreadable' });
    expect(await anonymizeStatement(new Uint8Array(0), { names: [] })).toEqual({
      ok: false,
      reason: 'unreadable',
    });
  });

  it('liefert mit gleichen secrets ein identisches layout', async () => {
    const pdf = await textPdf(SAMPLE);
    const a = await anonymizeStatement(pdf, { names: ['Mustermann'], secrets: FIXED });
    const b = await anonymizeStatement(pdf, { names: ['Mustermann'], secrets: FIXED });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.layout).toBe(b.layout);
  });

  it('füllt die Saldenkette, wenn ein Profil erkannt wurde', async () => {
    const chain = new Map<string, number>();
    const result = await anonymizeStatement(await readFile(FIXTURE), { names: [], secrets: FIXED, chain });
    expect(result.ok).toBe(true);
    expect(chain.size).toBeGreaterThan(0);
  });
});
