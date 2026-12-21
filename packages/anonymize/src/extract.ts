import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-expect-error pdfjs liefert keine Typen für das Worker-Modul
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import type { PageText, TextItem } from './types.ts';

// In Electrons utilityProcess hält pdfjs sich nicht für Node und verlangt einen workerSrc.
// Das Worker-Modul direkt bereitzustellen, nutzt den Hauptthread-Worker ohne Dateipfad.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= pdfjsWorker;

// Liest die Textebene jeder Seite. Wirft Error('verschlüsselt') bei Passwortschutz
// und Error('keine Textebene') bei Seiten ganz ohne Text.
export async function extractPages(data: Uint8Array): Promise<PageText[]> {
  const task = pdfjs.getDocument({ data, disableFontFace: true, verbosity: 0 });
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
