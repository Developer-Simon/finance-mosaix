import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { PageText } from './types.ts';

// Erzeugt ein neues PDF mit dem Text der Seiten an denselben Positionen.
// Nicht darstellbare Zeichen werden durch '?' ersetzt.
export async function renderPdf(pages: PageText[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);

  for (const pageText of pages) {
    const page = out.addPage([pageText.width, pageText.height]);
    for (const item of pageText.items) {
      const str = [...item.str].map((ch) => safeChar(ch, font)).join('');
      page.drawText(str, { x: item.x, y: item.y, size: item.fontSize, font });
    }
  }

  out.setTitle('');
  out.setAuthor('');
  out.setSubject('');
  out.setKeywords([]);
  out.setProducer('finance-mosaix pdf-anonymize');
  out.setCreator('finance-mosaix pdf-anonymize');
  const epoch = new Date('2000-01-01T00:00:00Z');
  out.setCreationDate(epoch);
  out.setModificationDate(epoch);

  return out.save();
}

function safeChar(ch: string, font: { encodeText(text: string): unknown }): string {
  try {
    font.encodeText(ch);
    return ch;
  } catch {
    return '?';
  }
}
