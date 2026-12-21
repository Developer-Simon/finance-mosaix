import { Canvas, formatCents, makeIban, printed, renderFixture, type Fixture, type Variant } from './core.ts';

export type TrTxn = { date: string; type: 'Kartentransaktion' | 'Überweisung' | 'Zinsen' | 'Lastschrift'; text: string; dir: 'in' | 'out'; cents: number };
export type TrSecurity = { date: string; text: string; isin: string; qtyMilli: number; priceCents: number; cents: number };

const TXNS: TrTxn[] = [
  { date: '2025-03-03', type: 'Lastschrift', text: 'Stadtwerke Musterhaus', dir: 'out', cents: 6430 },
  { date: '2025-03-05', type: 'Kartentransaktion', text: 'Bäckerei Beispiel', dir: 'out', cents: 1240 },
  { date: '2025-03-07', type: 'Überweisung', text: 'Beispiel GmbH Gehalt', dir: 'in', cents: 210000 },
  { date: '2025-03-09', type: 'Kartentransaktion', text: 'Markt Beispiel', dir: 'out', cents: 3875 },
  { date: '2025-03-10', type: 'Zinsen', text: 'Zinsgutschrift', dir: 'in', cents: 410 },
  { date: '2025-03-11', type: 'Lastschrift', text: 'Streaming Musterdienst', dir: 'out', cents: 1599 },
  { date: '2025-03-12', type: 'Kartentransaktion', text: 'Tankstelle Muster\nSonnenweg 4', dir: 'out', cents: 2450 },
  { date: '2025-03-14', type: 'Überweisung', text: 'Erstattung Beispielversicherung', dir: 'in', cents: 90000 },
  { date: '2025-03-15', type: 'Kartentransaktion', text: 'Kiosk Muster', dir: 'out', cents: 890 },
  { date: '2025-03-17', type: 'Überweisung', text: 'Rückzahlung Depot', dir: 'in', cents: 108000000 },
  { date: '2025-03-18', type: 'Lastschrift', text: 'Fitnessstudio Muster', dir: 'out', cents: 4999 },
  { date: '2025-03-20', type: 'Kartentransaktion', text: 'Drogerie Beispiel', dir: 'out', cents: 1820 },
  { date: '2025-03-24', type: 'Überweisung', text: 'Beispiel Verwaltung Miete', dir: 'out', cents: 45000 },
  { date: '2025-03-28', type: 'Zinsen', text: 'Zinsgutschrift Tagesgeld', dir: 'in', cents: 120 },
];

const SECURITIES: TrSecurity[] = [
  { date: '2025-03-02', text: 'Beispiel Welt ETF', isin: 'XX0000000001', qtyMilli: 2500, priceCents: 1234, cents: Math.round((2500 * 1234) / 1000) },
  { date: '2025-03-05', text: 'Muster Global ETF', isin: 'XX0000000002', qtyMilli: 1200, priceCents: 5678, cents: Math.round((1200 * 5678) / 1000) },
  { date: '2025-03-09', text: 'Beispiel Europa ETF', isin: 'XX0000000003', qtyMilli: 3100, priceCents: 2345, cents: Math.round((3100 * 2345) / 1000) },
  { date: '2025-03-13', text: 'Muster Tech ETF', isin: 'XX0000000004', qtyMilli: 800, priceCents: 9876, cents: Math.round((800 * 9876) / 1000) },
  { date: '2025-03-17', text: 'Beispiel Welt ETF', isin: 'XX0000000001', qtyMilli: 1750, priceCents: 1250, cents: Math.round((1750 * 1250) / 1000) },
  { date: '2025-03-21', text: 'Muster Global ETF', isin: 'XX0000000002', qtyMilli: 950, priceCents: 5690, cents: Math.round((950 * 5690) / 1000) },
];

const START_CENTS = 7830009;
const IN_SUM = TXNS.filter((t) => t.dir === 'in').reduce((a, t) => a + t.cents, 0);
const OUT_SUM = TXNS.filter((t) => t.dir === 'out').reduce((a, t) => a + t.cents, 0);

export const TR_DATA = {
  from: '2025-03-01',
  to: '2025-03-31',
  startCents: START_CENTS,
  endCents: START_CENTS + IN_SUM - OUT_SUM,
  txns: TXNS,
  securities: SECURITIES,
};

const TXNS_PER_PAGE = 5;
const MONTHS = ['Jan.', 'Feb.', 'Mär.', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];

// 2025-03-05 -> "05 Mär. 2025"
function longDate(iso: string): string {
  return `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
}

function pageHead(c: Canvas): void {
  c.at(815);
  c.text(75, 'TRADE REPUBLIC BANK');
  c.down(11);
  c.words(75, 'Beispielallee 1 12345 MUSTERSTADT');
}

function pageFoot(c: Canvas, page: number, total: number): void {
  c.at(60);
  c.words(75, 'Beispielbank Verwahrung GmbH, Musterweg 9, 10000 Beispielstadt');
  c.down(10);
  c.words(75, 'Erstellt am 2025-04-01 08:00:00 Europe/Berlin');
  c.at(60 - 10);
  c.right(490, `Seite ${page} von ${total}`);
}

function tableHeader(c: Canvas): void {
  c.words(75, 'DATUM');
  c.words(105, 'TYP');
  c.words(165, 'BESCHREIBUNG');
  c.words(330, 'ZAHLUNGSEINGANG');
  c.words(410, 'ZAHLUNGSAUSGANG');
  c.words(545, 'SALDO');
  c.down(20);
}

// Ein Umsatz: Tag, Monat/Typ/Beschreibung mit Beträgen, optionale Zeilen der Beschreibung, Jahr.
function txnRow(c: Canvas, t: TrTxn, saldo: number, shown: number): void {
  const [first, ...rest] = t.text.split('\n');
  c.text(75, t.date.slice(8, 10));
  c.down(11);
  c.text(75, MONTHS[Number(t.date.slice(5, 7)) - 1]!);
  c.text(105, t.type);
  c.text(165, first!);
  const amount = `${formatCents(shown)} €`;
  if (t.dir === 'in') c.right(415, amount);
  else c.right(470, amount);
  c.right(540, `${formatCents(saldo)} €`);
  for (const line of rest) {
    c.down(11);
    c.text(165, line);
  }
  c.down(11);
  c.text(75, t.date.slice(0, 4));
  c.down(19);
}

function securityRow(c: Canvas, s: TrSecurity): void {
  c.text(75, longDate(s.date));
  c.text(105, 'Sparplan');
  c.text(165, s.text);
  c.right(370, (s.qtyMilli / 1000).toFixed(3).replace('.', ','));
  c.right(425, `${formatCents(s.priceCents)} €`);
  c.right(540, `${formatCents(s.cents)} €`);
  c.down(11);
  c.text(165, `ISIN: ${s.isin}`);
  c.down(19);
}

export async function buildTradeRepublic(variant: Variant): Promise<Fixture> {
  const c = await Canvas.create();
  const txnPages = Math.ceil(TXNS.length / TXNS_PER_PAGE);
  const total = txnPages + 2;
  const d = TR_DATA;

  // Seite 1: Kontokopf und Übersicht, danach die ersten Umsätze.
  pageHead(c);
  c.at(745);
  c.words(75, 'ERIKA MUSTERMANN');
  c.down(12);
  c.words(75, 'Musterstraße 12');
  c.down(12);
  c.words(75, '12345 Musterstadt');
  c.at(745);
  c.words(375, 'DATUM');
  c.down(12);
  c.words(375, `${longDate(d.from)} - ${longDate(d.to)}`);
  c.down(12);
  c.words(375, 'IBAN');
  c.words(420, makeIban('12345678', '0000012345'));
  c.down(12);
  c.words(375, 'BIC');
  c.words(420, 'TESTDEFFXXX');
  c.at(660);
  c.words(75, 'KONTOÜBERSICHT');
  c.down(18);
  c.text(75, 'PRODUKT');
  c.text(145, 'ANFANGSSALDO');
  c.text(235, 'ZAHLUNGSEINGANG');
  c.text(340, 'ZAHLUNGSAUSGANG');
  c.text(490, 'ENDSALDO');
  c.down(14);
  c.text(75, 'Verrechnungskonto');
  c.text(145, `${formatCents(d.startCents)} €`);
  c.text(235, `${formatCents(IN_SUM)} €`);
  c.text(340, `${formatCents(OUT_SUM)} €`);
  c.text(490, `${formatCents(d.endCents)} €`);
  c.down(30);
  c.words(75, 'UMSATZÜBERSICHT');
  c.down(18);
  tableHeader(c);

  let saldo = d.startCents;
  TXNS.forEach((t, i) => {
    const signed = t.dir === 'in' ? t.cents : -t.cents;
    saldo += signed;
    if (i > 0 && i % TXNS_PER_PAGE === 0) {
      c.addPage();
      pageHead(c);
      c.at(745);
      tableHeader(c);
    }
    txnRow(c, t, saldo, printed(variant, i, t.cents));
  });
  pageFoot(c, 1, total);

  // Wertpapierblock auf eigener Seite.
  c.addPage();
  pageHead(c);
  c.at(745);
  c.words(75, 'WERTPAPIERE');
  c.down(18);
  c.text(75, 'DATUM');
  c.text(105, 'TYP');
  c.text(165, 'BESCHREIBUNG');
  c.right(370, 'ANZAHL');
  c.right(425, 'KURS');
  c.right(540, 'BETRAG');
  c.down(20);
  for (const s of TR_DATA.securities) securityRow(c, s);
  pageFoot(c, txnPages + 1, total);

  // Letzte Seite mit den Hinweisen.
  c.addPage();
  pageHead(c);
  c.at(745);
  c.words(75, 'HINWEISE ZUM KONTOAUSZUG');
  c.down(20);
  c.words(75, 'Dieser Kontoauszug ist ein erfundenes Beispiel ohne echte Daten.');
  c.down(12);
  c.words(75, 'Alle Beträge sind in Euro angegeben, Umsätze erscheinen in der Reihenfolge ihrer Verbuchung.');
  pageFoot(c, total, total);

  if (variant === 'truncated') c.keepPages(2);
  return renderFixture(c);
}
