import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

// Erzeugt die synthetischen Beispiel-PDFs unter .docs/pdf-samples/synthetic/.
// Alle Daten sind erfunden. Die Zeichen − und → gibt es in der Helvetica-Kodierung nicht,
// sie werden mit der Symbol-Schrift gezeichnet.
const outDir = fileURLToPath(new URL('../../.docs/pdf-samples/synthetic/', import.meta.url));

const SPECIAL = /([−→])/;

// Zeichnet eine Textzeile; Helvetica für den Text, Symbol für − und →, jeweils an der passenden x-Position.
function drawLine(
  page: PDFPage,
  font: PDFFont,
  symbol: PDFFont,
  text: string,
  x: number,
  y: number,
  size = 10,
): void {
  let cursor = x;
  for (const part of text.split(SPECIAL)) {
    if (part === '') continue;
    const f = part === '−' || part === '→' ? symbol : font;
    page.drawText(part, { x: cursor, y, size, font: f });
    cursor += f.widthOfTextAtSize(part, size);
  }
}

async function makeStatement(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const symbol = await doc.embedFont(StandardFonts.Symbol);
  const page = doc.addPage([595, 842]);

  const line = (text: string, x: number, y: number, size?: number) =>
    drawLine(page, font, symbol, text, x, y, size);

  line('Erika Mustermann', 50, 780, 12);
  line('Musterstraße 12', 50, 765);
  line('12345 Musterstadt', 50, 752);
  line('E-Mail erika@example.com', 50, 739);

  line('Kontoauszug', 50, 700, 14);
  line('Kundennummer 123 4567890', 50, 682);
  line('IBAN DE89 3704 0044 0532 0130 00', 50, 669);

  line('Alter Saldo 01.12.2025 +1.000,00', 50, 640, 11);

  line('Datum', 50, 615, 9);
  line('Text', 120, 615, 9);
  line('Referenz', 340, 615, 9);
  line('Betrag', 470, 615, 9);

  line('02.12.2025', 50, 597);
  line('Lastschrift Stadtwerke Musterhaus', 120, 597);
  line('AB12CD34EF', 340, 597);
  line('−25,00', 470, 597);

  line('05.12.2025', 50, 580);
  line('Überweisung Gehalt Beispiel GmbH', 120, 580);
  line('GH56IJ78KL', 340, 580);
  line('500,00', 470, 580);

  line('09.12.2025', 50, 563);
  line('Kartenzahlung → Bäckerei Beispiel', 120, 563);
  line('MN90OP12QR', 340, 563);
  line('8,50', 470, 563);

  line('Neuer Saldo 31.12.2025 +1.466,50', 50, 530, 11);

  return doc.save();
}

async function makeEmpty(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawRectangle({ x: 100, y: 100, width: 200, height: 100 });
  return doc.save();
}

await mkdir(outDir, { recursive: true });
await writeFile(`${outDir}beispiel.pdf`, await makeStatement());
await writeFile(`${outDir}leer.pdf`, await makeEmpty());
console.log(`geschrieben: ${outDir}beispiel.pdf, ${outDir}leer.pdf`);
