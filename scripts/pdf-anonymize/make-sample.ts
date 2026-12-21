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

// comdirect-artige Auszüge: Spalten wie im Testdokument (test/comdirect.test.ts), Beträge rechtsbündig an x=520.
const COL = { date: 60, text: 150, iban: 200, out: 440, in: 500, right: 520 };

type Cell = { x: number; text: string } | { right: number; text: string };
type Txn = { date: string; text: string; amount: string; newPage?: boolean };
type Account = { name: string; iban?: string; opening: [string, string]; txns: Txn[]; closing: [string, string] };
type ComdirectStatement = {
  nr: number;
  date: string;
  accounts: Account[];
  overview: { name: string; amount: string; iban?: string }[];
  total: string;
};

async function makeComdirect(s: ComdirectStatement): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let page = doc.addPage([595, 842]);
  let y = 800;

  // Jedes Wort wird als eigenes drawText gezeichnet, mit Wortabstand als Lücke.
  const drawWords = (text: string, x: number, size: number) => {
    const space = font.widthOfTextAtSize(' ', size);
    let cursor = x;
    for (const word of text.split(' ')) {
      page.drawText(word, { x: cursor, y, size, font });
      cursor += font.widthOfTextAtSize(word, size) + space;
    }
  };
  const row = (cells: Cell[], size = 10, gap = 17) => {
    for (const c of cells) {
      if ('right' in c) drawWords(c.text, c.right - font.widthOfTextAtSize(c.text, size), size);
      else drawWords(c.text, c.x, size);
    }
    y -= gap;
  };
  const tableHeader = () =>
    row(
      [
        { x: COL.date, text: 'Buchungstag' },
        { x: COL.text, text: 'Vorgang' },
        { x: COL.out, text: 'Ausgang' },
        { x: COL.in, text: 'Eingang' },
      ],
      9,
    );
  const newPage = () => {
    page = doc.addPage([595, 842]);
    y = 800;
  };

  row([{ x: COL.date, text: 'comdirect' }], 14, 22);
  row([{ x: COL.date, text: `Finanzreport Nr. ${s.nr} per ${s.date}` }]);
  row([{ x: COL.date, text: 'Erika Mustermann' }]);
  row([{ x: COL.date, text: 'Musterstraße 12' }]);
  row([{ x: COL.date, text: '12345 Musterstadt' }], 10, 30);

  row([{ x: COL.date, text: 'Kontoübersicht' }], 12, 22);
  row([{ x: COL.date, text: 'Ihre aktuellen Salden … Saldo in EUR' }], 10, 22);
  for (const o of s.overview) {
    row([
      { x: COL.date, text: o.name },
      ...(o.iban === undefined ? [] : [{ x: COL.iban, text: o.iban }]),
      { right: COL.right, text: o.amount },
    ]);
  }
  row([{ x: COL.date, text: `Gesamtsaldo ${s.date}` }, { right: COL.right, text: s.total }], 10, 30);

  for (const a of s.accounts) {
    row([{ x: COL.date, text: a.name }, ...(a.iban === undefined ? [] : [{ x: COL.iban, text: a.iban }])], 10, 22);
    tableHeader();
    row([{ x: COL.date, text: a.opening[0] }, { right: COL.right, text: a.opening[1] }]);
    for (const t of a.txns) {
      if (t.newPage === true) {
        newPage();
        tableHeader();
      }
      row([
        { x: COL.date, text: t.date },
        { x: COL.text, text: t.text },
        { right: COL.right, text: t.amount },
      ]);
    }
    row([{ x: COL.date, text: a.closing[0] }, { right: COL.right, text: a.closing[1] }], 10, 30);
  }

  return doc.save();
}

// März: Alter Saldo 01.03.2025 -> Neuer Saldo 01.04.2025; Seitenumbruch vor dem letzten Umsatz.
const MARCH: ComdirectStatement = {
  nr: 3,
  date: '01.04.2025',
  accounts: [
    {
      name: 'Girokonto',
      iban: 'DE89 3704 0044 0532 0130 00',
      opening: ['Alter Saldo 01.03.2025', '+1.000,00'],
      txns: [
        { date: '03.03.2025', text: 'Lastschrift Stadtwerke Musterhaus', amount: '-64,30' },
        { date: '05.03.2025', text: 'Gehalt Beispiel GmbH', amount: '+2.100,00' },
        { date: '12.03.2025', text: 'Kartenzahlung Bäckerei Beispiel 12,40 EUR', amount: '-12,40' },
        { date: '20.03.2025', text: 'Überweisung Miete Beispiel Verwaltung', amount: '-850,00', newPage: true },
      ],
      closing: ['Neuer Saldo 01.04.2025', '+2.173,30'],
    },
    {
      name: 'Tagesgeld PLUS-Konto',
      opening: ['Alter Saldo 01.03.2025', '+5.000,00'],
      txns: [{ date: '31.03.2025', text: 'Zinsgutschrift', amount: '+4,10' }],
      closing: ['Neuer Saldo 01.04.2025', '+5.004,10'],
    },
  ],
  overview: [
    { name: 'Girokonto', iban: 'DE89 3704 0044 0532 0130 00', amount: '+2.173,30' },
    { name: 'Tagesgeld PLUS-Konto', amount: '+5.004,10' },
    { name: 'Depot', amount: '+3.000,00' },
  ],
  total: '+10.177,40',
};

// April: Alter Saldo 01.04.2025 = Neuer Saldo März; Neuer Saldo 01.05.2025.
const APRIL: ComdirectStatement = {
  nr: 4,
  date: '01.05.2025',
  accounts: [
    {
      name: 'Girokonto',
      iban: 'DE89 3704 0044 0532 0130 00',
      opening: ['Alter Saldo 01.04.2025', '+2.173,30'],
      txns: [
        { date: '02.04.2025', text: 'Lastschrift Versicherung Beispiel AG', amount: '-48,90' },
        { date: '10.04.2025', text: 'Dauerauftrag Sparplan Beispiel', amount: '-200,00' },
        { date: '15.04.2025', text: 'Kartenzahlung Tankstelle Beispiel 54,20 EUR', amount: '-54,20' },
        { date: '25.04.2025', text: 'Gehalt Beispiel GmbH', amount: '+2.100,00' },
      ],
      closing: ['Neuer Saldo 01.05.2025', '+3.970,20'],
    },
    {
      name: 'Tagesgeld PLUS-Konto',
      opening: ['Alter Saldo 01.04.2025', '+5.004,10'],
      txns: [{ date: '30.04.2025', text: 'Zinsgutschrift', amount: '+4,20' }],
      closing: ['Neuer Saldo 01.05.2025', '+5.008,30'],
    },
  ],
  overview: [
    { name: 'Girokonto', iban: 'DE89 3704 0044 0532 0130 00', amount: '+3.970,20' },
    { name: 'Tagesgeld PLUS-Konto', amount: '+5.008,30' },
    { name: 'Depot', amount: '+3.150,00' },
  ],
  total: '+12.128,50',
};

await mkdir(outDir, { recursive: true });
await writeFile(`${outDir}beispiel.pdf`, await makeStatement());
await writeFile(`${outDir}leer.pdf`, await makeEmpty());
await writeFile(`${outDir}comdirect-03.pdf`, await makeComdirect(MARCH));
await writeFile(`${outDir}comdirect-04.pdf`, await makeComdirect(APRIL));
console.log(`geschrieben: ${outDir}beispiel.pdf, ${outDir}leer.pdf, ${outDir}comdirect-03.pdf, ${outDir}comdirect-04.pdf`);
