import { PDFDocument, StandardFonts } from 'pdf-lib';

// Ein PDF mit einer Seite (A4), je Zeile eine Textzeile im 14-pt-Abstand.
export async function textPdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595.28, 841.89]);
  lines.forEach((line, i) => {
    page.drawText(line, { x: 50, y: 800 - i * 14, size: 10, font });
  });
  return doc.save();
}

// Ein PDF mit einer leeren Seite, ohne Textebene.
export async function blankPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]);
  return doc.save();
}
