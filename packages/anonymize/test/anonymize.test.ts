import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { anonymizeStatement, newSecrets } from '../src/index.ts';
import { extractPages } from '../src/extract.ts';
import { blankPdf, textPdf } from './helpers.ts';

const SAMPLE = ['Erika Mustermann', 'IBAN DE89 3704 0044 0532 0130 00', 'Lastschrift -23,40 am 03.03.2026'];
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
    const result = await anonymizeStatement(await readFile(FIXTURE), { names: [] });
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
    const secrets = newSecrets();
    const pdf = await textPdf(SAMPLE);
    const a = await anonymizeStatement(pdf, { names: ['Mustermann'], secrets });
    const b = await anonymizeStatement(pdf, { names: ['Mustermann'], secrets });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.layout).toBe(b.layout);
  });

  it('füllt die Saldenkette, wenn ein Profil erkannt wurde', async () => {
    const chain = new Map<string, number>();
    const result = await anonymizeStatement(await readFile(FIXTURE), { names: [], chain });
    expect(result.ok).toBe(true);
    expect(chain.size).toBeGreaterThan(0);
  });
});
