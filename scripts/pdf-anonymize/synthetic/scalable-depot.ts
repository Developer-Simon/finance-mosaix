import { Canvas, dmy, makeIban, renderFixture, type Fixture } from './core.ts';

// Erfundene Belege der Scalable Capital Bank: Abrechnungen (Kauf, Verkauf, Sparplan), Dividende und ein
// eingehender Depotübertrag. Alle Daten sind erfunden. Gebaut wird nur die Variante "ok"; abgeschnittene
// oder falsche Belege entstehen in den Tests aus den Zeilen.

export type ScalableDepotFixture = 'abrechnung-sparplan-2025-10' | 'abrechnung-verkauf-2025-11' | 'dividende-2025-09' | 'eingang-2021-12' | 'depotauszug-2025-06';

const BANK = 'Scalable Capital Bank GmbH • Beispielallee 1, 12345 Musterstadt';
const DEPOT_NUMBER = '2345678901';
const SC_IBAN = makeIban('12034567', '0000086420');

interface Fee { label: string; amount: string }

// Abrechnung: Tabelle Typ, Wertpapier, Anzahl, Kurs, Betrag; danach Gebühren und Steuern, Schlusszeile.
interface SettlementData {
  subtitle: string;        // Untertitel unter dem Titel; beginnt bei Sparplänen mit "Sparplan"
  date: string;            // ISO, Ausführungstag
  ref: string;             // Referenz, letztes Element der Ausführungszeile
  type: 'Kauf' | 'Verkauf';
  name: string;
  isin: string;
  quantity: string;        // gedruckt, z. B. "0,5 Stk."
  price: string;           // z. B. "200,00 EUR"
  amount: string;          // Betrag der Tabelle
  fees: Fee[];             // Vorzeichen wie gedruckt
  closing: { label: 'Belastung' | 'Gutschrift'; amount: string };
  valueDate: string;       // ISO, Valuta des Verrechnungskontos
  extraPage?: boolean;     // Seite 2 mit Steuerdetails (nicht gelesen)
}

const SETTLEMENTS: Record<'abrechnung-sparplan-2025-10' | 'abrechnung-verkauf-2025-11', SettlementData> = {
  'abrechnung-sparplan-2025-10': {
    subtitle: 'Sparplan / Automatische Ausführung',
    date: '2025-10-06',
    ref: 'SC1111',
    type: 'Kauf',
    name: 'Beispiel ETF',
    isin: 'IE00BSPL0011',
    quantity: '0,5 Stk.',
    price: '200,00 EUR',
    amount: '100,00 EUR',
    fees: [],
    closing: { label: 'Belastung', amount: '100,00 EUR' },
    valueDate: '2025-10-08',
  },
  'abrechnung-verkauf-2025-11': {
    subtitle: 'für Kundenauftrag',
    date: '2025-11-14',
    ref: 'SC2222',
    type: 'Verkauf',
    name: 'Muster AG',
    isin: 'DE000MSTR014',
    quantity: '10,00 Stk.',
    price: '50,00 EUR',
    amount: '500,00 EUR',
    fees: [
      { label: 'Ordergebühr', amount: '-0,99 EUR' },
      { label: 'Steuern', amount: '-12,01 EUR' },
    ],
    closing: { label: 'Gutschrift', amount: '487,00 EUR' },
    valueDate: '2025-11-18',
    extraPage: true,
  },
};

// Dividende: Kopf links (Wertpapier, ISIN, Verrechnungskonto; Werte ab x 171), Tabelle, Steuern, Nettobetrag, danach
// die steuerliche Aufteilung und eine zweite Seite. Die Depotnummer ist nicht gedruckt.
const DIVIDEND = {
  bookingDate: '2025-09-24',
  valueDate: '2025-09-25',
  name: 'Muster AG',
  isin: 'DE000MSTR014',
  quantity: '100',
  perShare: '0,50 EUR',
  gross: '50,00 EUR',
  taxes: '-13,19 EUR',
  net: '36,81 EUR',
};

// Depot-Eingang: Stück (Dezimalpunkt), Name, Buchung und Wertstellung; ISIN darunter.
const TRANSFER = {
  date: '2021-12-06',
  valueDate: '2021-12-09',
  positions: [
    { quantity: '140.125', name: 'Beispiel ETF', isin: 'IE00BSPL0011' },
    { quantity: '25.0', name: 'Muster AG', isin: 'DE000MSTR014' },
  ],
};

// Kopf: Bank mit Anschrift in der ersten Zeile, links die Adresse, rechts Datum und Seite, dann der Titel.
function pageHead(c: Canvas, date: string, page: number, pages: number, title: string): void {
  c.at(760);
  c.text(70, BANK, 6);
  c.down(30);
  c.text(70, 'Erika');
  c.text(94, 'Beispiel');
  c.down(12);
  c.text(70, 'Musterweg 11');
  c.down(12);
  c.text(70, '12345 Musterstadt');
  c.text(441, 'Datum', 7);
  c.right(523, dmy(date), 7);
  c.down(12);
  c.text(70, 'Musterland');
  c.text(441, 'Seite', 7);
  c.right(523, `${page} / ${pages}`, 7);
  c.at(650);
  c.text(70, title, 14);
}

// Fuß: Beginn mit der Postleitzahl in der Stückspalte, rechts die Seitenzahl.
function pageFoot(c: Canvas, page: number, pages: number): void {
  c.at(70);
  c.text(70, 'Dieser Beleg ist ein erfundenes Beispiel ohne echte Daten.', 7);
  c.down(14);
  c.text(70, 'Scalable Capital Bank GmbH', 6);
  c.text(163, 'HRB 123456', 6);
  c.text(253, 'Geschäftsführung: Max Muster', 6);
  c.down(9);
  c.text(70, '12345 Musterstadt', 6);
  c.text(163, 'USt.-Id. Nr.: DE000000000', 6);
  c.right(523, `${page} / ${pages}`, 6);
}

// Abrechnung: Auftragsdaten in zwei Spalten, Tabelle, Gebühren und Steuern, Schlusszeile, Satz zum Verrechnungskonto.
async function buildSettlement(d: SettlementData): Promise<Fixture> {
  const c = await Canvas.create();
  const pages = d.extraPage ? 2 : 1;
  pageHead(c, d.date, 1, pages, 'Wertpapierabrechnung');
  c.down(18);
  c.text(70, d.subtitle);

  // Je Zeile zwei Angaben: links Beschriftung und Wert, rechts Beschriftung und Wert.
  const info: [string, string, string, string][] = [
    ['Typ', 'LIMIT', 'Order', 'ORDER7777'],
    ['Ausführung', `${dmy(d.date)} 08:00:00`, 'Referenz', d.ref],
    ['Ausführungsplatz', 'XBSP', 'Lagerland', 'Musterland'],
    ['Depot', DEPOT_NUMBER, 'Verwahrung', 'Wertpapierrechnung'],
  ];
  c.down(12);
  for (const [left, value, label, right] of info) {
    c.down(14);
    c.text(70, left);
    c.right(290, value);
    c.text(309, label);
    c.right(523, right);
  }

  c.down(30);
  c.text(72, 'Typ', 7);
  c.text(111, 'Wertpapier', 7);
  c.right(416, 'Anzahl', 7);
  c.right(470, 'Kurs', 7);
  c.right(523, 'Betrag', 7);
  c.down(16);
  c.text(72, d.type);
  c.text(111, d.name);
  c.right(416, d.quantity);
  c.right(470, d.price);
  c.right(523, d.amount);
  c.down(12);
  c.text(111, d.isin);

  // Beschriftung und Betrag stehen beide rechtsbündig am rechten Rand.
  for (const row of [...d.fees, d.closing]) {
    c.down(16);
    c.right(465, row.label);
    c.right(523, row.amount);
  }

  c.down(30);
  c.text(70, `Der Betrag wird mit dem Verrechnungskonto ${SC_IBAN} (Valuta: ${dmy(d.valueDate)}) verrechnet.`);
  pageFoot(c, 1, pages);

  if (d.extraPage) {
    // Seite 2 mit Steuerdetails; der Leser liest sie nicht.
    c.addPage();
    c.at(700);
    c.text(70, 'Wertpapierabrechnung', 14);
    c.down(18);
    c.text(70, `Verkauf ${d.quantity} ${d.name}`);
    c.down(30);
    c.text(71, 'Kapitalertragsteuer');
    c.right(523, '11,39 EUR');
    c.down(16);
    c.right(465, 'Summe Steuern');
    c.right(523, '12,01 EUR');
    pageFoot(c, 2, pages);
  }
  return renderFixture(c);
}

async function buildDividend(): Promise<Fixture> {
  const c = await Canvas.create();
  pageHead(c, DIVIDEND.bookingDate, 1, 2, 'Dividende');
  c.down(18);
  c.text(70, 'Für 01.07.2024 - 30.06.2025');
  c.down(10);
  for (const [label, value] of [
    ['Zugehöriges Wertpapier', DIVIDEND.name],
    ['ISIN', DIVIDEND.isin],
    ['Berechtigte Anzahl', DIVIDEND.quantity],
    ['Ex Tag', '22.09.2025'],
    ['Verrechnungskonto', `${SC_IBAN} (BEISPIELBIC)`],
  ] as const) {
    c.down(14);
    c.text(70, label);
    c.text(171, value);
  }

  c.down(30);
  c.text(72, 'Buchung', 7);
  c.text(116, 'Wertstellung', 7);
  c.text(174, 'Typ', 7);
  c.right(436, 'Betrag / Stk.', 7);
  c.right(470, 'Anzahl', 7);
  c.right(523, 'Gesamt', 7);
  c.down(16);
  c.text(72, dmy(DIVIDEND.bookingDate), 7);
  c.text(116, dmy(DIVIDEND.valueDate), 7);
  c.text(174, 'Gutschrift');
  c.right(436, DIVIDEND.perShare);
  c.right(470, DIVIDEND.quantity);
  c.right(523, DIVIDEND.gross);
  c.down(16);
  c.right(465, 'Steuern');
  c.right(523, DIVIDEND.taxes);
  c.down(16);
  c.right(465, 'Nettobetrag');
  c.right(523, DIVIDEND.net);

  // Weitere Tabelle mit Beträgen auf derselben Seite; sie gehört nicht zur Abrechnung.
  c.down(24);
  c.text(70, 'Bitte prüfen Sie die Angaben auf ihre Richtigkeit.');
  c.down(16);
  c.text(70, 'Steuerliche Aufteilung der Erträge');
  c.down(16);
  c.text(71, 'Gewinn und Verlust');
  c.right(523, '50,00 EUR');
  c.down(16);
  c.right(465, 'Zu versteuern');
  c.right(523, '50,00 EUR');
  pageFoot(c, 1, 2);

  c.addPage();
  c.at(700);
  c.text(70, 'Dividende', 14);
  c.down(30);
  c.text(72, 'Kapitalertragsteuer');
  c.right(523, '12,50 EUR');
  pageFoot(c, 2, 2);
  return renderFixture(c);
}

// Eingehender Depotübertrag: Stück, Name, Verwahrung, Buchung und Wertstellung; ISIN und Lagerland darunter.
async function buildTransfer(): Promise<Fixture> {
  const c = await Canvas.create();
  pageHead(c, '2021-12-08', 1, 1, 'Wertpapiereingang');
  c.down(18);
  c.text(70, `in Depot ${DEPOT_NUMBER}`);
  c.down(30);
  c.text(72, 'Stückzahl', 7);
  c.text(127, 'Wertpapier', 7);
  c.text(279, 'Verwahrung', 7);
  c.right(446, 'Buchung', 7);
  c.right(523, 'Wertstellung', 7);
  c.down(10);
  c.text(279, 'Lagerland', 7);
  for (const p of TRANSFER.positions) {
    c.down(16);
    c.text(72, p.quantity);
    c.text(127, p.name);
    c.text(279, 'Wertpapierrechnung');
    c.right(446, dmy(TRANSFER.date), 7);
    c.right(523, dmy(TRANSFER.valueDate), 7);
    c.down(12);
    c.text(127, p.isin);
    c.text(279, 'Musterland');
  }
  pageFoot(c, 1, 1);
  return renderFixture(c);
}

// Depotauszug: Seite 1 mit der Verteilung auf die Gruppen und dem Gesamtwert, Seite 2 mit einer Tabelle je Gruppe
// und Gruppenende "Gesamt". Der Kurs ist nicht gedruckt.
const HOLDINGS = {
  date: '2025-06-30',
  groups: [
    { title: 'Beispiel Portfolio Welt', share: '23,08 %', quantity: '12.5000', name: 'Beispiel ETF', isin: 'IE00BSPL0011', value: '1.500,00 EUR' },
    { title: 'Beispiel Portfolio Aktien', share: '76,92 %', quantity: '100.0', name: 'Muster AG', isin: 'DE000MSTR014', value: '5.000,00 EUR' },
  ],
  total: '6.500,00 EUR',
};

async function buildHoldings(): Promise<Fixture> {
  const c = await Canvas.create();
  const subtitle = (): void => {
    c.down(18);
    c.text(70, `per ${dmy(HOLDINGS.date)}`);
    c.text(128, '•');
    c.text(134, `Depot ${DEPOT_NUMBER}`);
  };
  const sum = (amount: string): void => {
    c.down(16);
    c.right(460, 'Gesamt');
    c.right(523, amount);
  };

  pageHead(c, '2025-07-02', 1, 2, 'Depotauszug');
  subtitle();
  c.down(24);
  c.text(70, 'Gesamtübersicht');
  c.down(16);
  c.text(72, 'Portfolio', 7);
  c.right(465, 'Anteil', 7);
  c.right(523, 'Gesamtwert', 7);
  for (const g of HOLDINGS.groups) {
    c.down(16);
    c.text(72, g.title);
    c.right(460, g.share);
    c.right(523, g.value);
  }
  sum(HOLDINGS.total);
  pageFoot(c, 1, 2);

  c.addPage();
  c.at(780);
  c.text(70, 'Depotauszug', 14);
  subtitle();
  for (const g of HOLDINGS.groups) {
    c.down(30);
    c.text(70, g.title);
    c.down(16);
    c.text(72, 'Stückzahl', 7);
    c.text(120, 'Wertpapier', 7);
    c.right(460, 'Verwahrung', 7);
    c.right(523, 'Gesamtwert', 7);
    c.down(16);
    c.text(72, g.quantity);
    c.text(120, g.name);
    c.right(460, 'Wertpapierrechnung');
    c.right(523, g.value);
    c.down(12);
    c.text(120, g.isin);
    c.right(460, 'LU');
    sum(g.value);
  }
  pageFoot(c, 2, 2);
  return renderFixture(c);
}

// Baut einen Beleg (nur Variante "ok").
export async function buildScalableDepot(name: ScalableDepotFixture): Promise<Fixture> {
  if (name === 'depotauszug-2025-06') return buildHoldings();
  if (name === 'dividende-2025-09') return buildDividend();
  if (name === 'eingang-2021-12') return buildTransfer();
  return buildSettlement(SETTLEMENTS[name]);
}
