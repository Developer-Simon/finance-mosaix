import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { extractPages } from '@mosaix/anonymize/extract';
import { mod97, toDigits } from '@mosaix/anonymize/rules';
import { toLayoutText } from '@mosaix/anonymize/layout';
import type { PageText } from '@mosaix/anonymize/types';

export type Variant = 'ok' | 'truncated' | 'balance-error';
export type Fixture = { pdf: Uint8Array; pages: PageText[]; layout: string };

// Deutsches Zahlenformat: 123456 -> "1.234,56".
export function formatCents(cents: number, opts: { sign?: 'always' | 'neg'; suffix?: string } = {}): string {
  const abs = Math.abs(cents);
  const euros = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const frac = String(abs % 100).padStart(2, '0');
  let sign = '';
  if (cents < 0) sign = '-';
  else if (opts.sign === 'always') sign = '+';
  const body = `${sign}${euros},${frac}`;
  return opts.suffix ? `${body} ${opts.suffix}` : body;
}

// 2025-03-05 -> 05.03.2025
export function dmy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

// Prüfziffer wie fakeIban in rules.ts.
export function makeIban(blz: string, account: string): string {
  const body = blz + account;
  const check = String(98 - mod97(toDigits(body + 'DE' + '00'))).padStart(2, '0');
  return `DE${check}${body}`;
}

// Vierergruppen mit Leerzeichen: DE12 3704 0044 ...
export function groupIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, '$1 ');
}

// Der gedruckte Betrag weicht nur bei balance-error vom Sollwert ab (zweiter Umsatz des ersten Kontos).
export function printed(variant: Variant, index: number, cents: number): number {
  return variant === 'balance-error' && index === 1 ? cents + 1 : cents;
}

// Zeichenfläche mit Cursor. Koordinaten wie bei pdf-lib (y von unten).
export class Canvas {
  private doc: PDFDocument;
  private font: PDFFont;
  private page: PDFPage;
  y = 800;

  private constructor(doc: PDFDocument, font: PDFFont, page: PDFPage) {
    this.doc = doc;
    this.font = font;
    this.page = page;
  }

  static async create(): Promise<Canvas> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    return new Canvas(doc, font, page);
  }

  addPage(): void {
    this.page = this.doc.addPage([595, 842]);
    this.y = 800;
  }

  text(x: number, str: string, size = 8): void {
    this.page.drawText(str, { x, y: this.y, size, font: this.font });
  }

  words(x: number, str: string, size = 8): void {
    const space = this.font.widthOfTextAtSize(' ', size);
    let cursor = x;
    for (const word of str.split(' ')) {
      this.page.drawText(word, { x: cursor, y: this.y, size, font: this.font });
      // Zusatzabstand 3 pt: bei 2 pt fasst pdfjs die Wörter wieder zu einem Item zusammen.
      cursor += this.font.widthOfTextAtSize(word, size) + space + 3;
    }
  }

  right(edge: number, str: string, size = 8): void {
    const width = this.font.widthOfTextAtSize(str, size);
    this.page.drawText(str, { x: edge - width, y: this.y, size, font: this.font });
  }

  at(y: number): void {
    this.y = y;
  }

  down(dy: number): void {
    this.y -= dy;
  }

  keepPages(n: number): void {
    for (let i = this.doc.getPageCount() - 1; i >= n; i--) this.doc.removePage(i);
  }

  async save(): Promise<Uint8Array> {
    this.doc.setTitle('');
    this.doc.setAuthor('');
    this.doc.setSubject('');
    this.doc.setKeywords([]);
    this.doc.setProducer('finance-mosaix synthetic fixtures');
    this.doc.setCreator('finance-mosaix synthetic fixtures');
    const epoch = new Date('2000-01-01T00:00:00Z');
    this.doc.setCreationDate(epoch);
    this.doc.setModificationDate(epoch);
    return this.doc.save();
  }
}

// Speichert das PDF, liest es mit dem echten Extraktor zurück und liefert Seiten und Layout.
export async function renderFixture(canvas: Canvas): Promise<Fixture> {
  const pdf = await canvas.save();
  const dir = await mkdtemp(join(tmpdir(), 'synthetic-'));
  try {
    const file = join(dir, 'fixture.pdf');
    await writeFile(file, pdf);
    const pages = await extractPages(new Uint8Array(await readFile(file)));
    const layout = pages.map(toLayoutText).join('\f\n');
    return { pdf, pages, layout };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
