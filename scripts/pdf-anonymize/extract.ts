import { readFile } from 'node:fs/promises';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PageText, TextItem } from './types.ts';

// Liest die Textebene jeder Seite. Wirft Error('verschlüsselt') bei Passwortschutz
// und Error('keine Textebene') bei Seiten ganz ohne Text.
export async function extractPages(file: string): Promise<PageText[]> {
  const data = new Uint8Array(await readFile(file));
  const task = pdfjs.getDocument({ data, disableFontFace: true });
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (err) {
    if (err instanceof Error && err.name === 'PasswordException') throw new Error('verschlüsselt');
    throw err;
  }

  try {
    const pages: PageText[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: TextItem[] = [];
      for (const item of content.items) {
        if (!('str' in item) || item.str === '') continue;
        items.push({
          str: item.str,
          x: item.transform[4] ?? 0,
          y: item.transform[5] ?? 0,
          fontSize: Math.hypot(item.transform[0] ?? 0, item.transform[1] ?? 0),
          width: item.width,
        });
      }
      if (items.length === 0) throw new Error('keine Textebene');
      pages.push({ width: viewport.width, height: viewport.height, items });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
