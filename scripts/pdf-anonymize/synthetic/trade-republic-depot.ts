import { Canvas, dmy, makeIban, renderFixture, type Fixture } from './core.ts';

// Erfundene Abrechnungen der Trade Republic im neuen und alten Layout sowie ein Depotübertrag. Alle Daten sind erfunden.
// Gebaut wird nur die Variante "ok"; abgeschnittene oder falsche Belege entstehen in den Tests aus den Zeilen.

export type DepotFixture =
  | 'kauf-2025-06'
  | 'verkauf-2025-09'
  | 'sparplan-2025-06'
  | 'saveback-2025-07'
  | 'roundup-2025-07'
  | 'dividende-2025-07'
  | 'alt-kauf-2019-03'
  | 'alt-verkauf-2019-11'
  | 'alt-dividende-2019-06'
  | 'alt-uebertrag-2020-01'
  | 'depotauszug-2020-03'
  | 'vermoegen-2025-12'
  | 'zinsen-2025-06'
  | 'zinsen-2024-04';

// rate: Umrechnungskurs in derselben Zeile (Dividende im neuen Layout).
interface Fee { label: string; amount: string; rate?: string }

interface TradeData {
  title: string;          // ganze Titelzeile, z. B. "WERTPAPIERABRECHNUNG SPARPLAN"
  order?: string;         // Beschriftung der zweiten Nummer im Kopf, z. B. "SPARPLAN"
  overview: string;       // Satz in ÜBERSICHT mit dem Ausführungstag
  date: string;           // TT.MM.JJJJ, Ausführungstag
  ref: string;
  name: string;
  addition?: string;      // zweite Namenszeile (altes Layout), z. B. "Inhaber-Aktien o.N."
  isin: string;
  quantity: string;       // gedruckt, z. B. "0,5 Stk."
  price: string;          // z. B. "120,00 EUR"
  amount: string;         // Betrag der Tabelle, z. B. "60,00 EUR"
  fees: Fee[];            // ABRECHNUNG, Vorzeichen wie gedruckt
  total: string;          // GESAMT der Abrechnung bzw. der Tabelle ohne ABRECHNUNG
  booked: string;         // Betrag in der BUCHUNG
  valueDate: string;      // ISO, Wertstellung
  old?: boolean;          // altes Layout: KURS, VALUTA, Beschriftungen ab x 329
}

// Spaltenlage je Layout: Kopfzeile, Beschriftungen rechts, Tabelle, rechter Rand der Beträge, Fußzeile.
interface Columns {
  head: [number, number, number]; label: number; name: number; qty: number; price: number; right: number;
  foot: [number, number, number, number]; valueWord: string;
}
const NEW_COLUMNS: Columns = {
  head: [48, 145, 229], label: 399, name: 48, qty: 248, price: 348, right: 547, foot: [37, 165, 281, 438], valueWord: 'WERTSTELLUNG',
};
// Dividende im neuen Layout: Spalte ERTRAG weiter links.
const DIVIDEND_COLUMNS: Columns = { ...NEW_COLUMNS, price: 323, foot: [35, 164, 279, 436], valueWord: 'DATUM DER ZAHLUNG' };
const OLD_COLUMNS: Columns = {
  head: [72, 161, 227], label: 329, name: 74, qty: 218, price: 291, right: 435, foot: [73, 167, 263, 374], valueWord: 'VALUTA',
};
// Listen (Depotauszug, Vermögensübersicht, Zinsabrechnung): Beschriftungen ab 389, Ränder bei 74 und 522.
const LIST_COLUMNS: Columns = {
  head: [74, 171, 255], label: 389, name: 74, qty: 74, price: 235, right: 522, foot: [73, 187, 293, 427], valueWord: '',
};

const DEPOT_NUMBER = '1234567890';
const TR_IBAN = makeIban('10012345', '0000013579');

const TRADES: Record<Exclude<DepotFixture, 'dividende-2025-07' | 'alt-dividende-2019-06' | 'alt-uebertrag-2020-01' | 'depotauszug-2020-03' | 'vermoegen-2025-12' | 'zinsen-2025-06' | 'zinsen-2024-04'>, TradeData> = {
  'kauf-2025-06': {
    title: 'WERTPAPIERABRECHNUNG',
    overview: 'Market-Order Kauf am 02.06.2025, um 08:10 Uhr (Europe/Berlin) an der Beispielbörse.',
    date: '02.06.2025',
    ref: 'aaaa-1111',
    name: 'Beispiel ETF',
    isin: 'IE00BSPL0011',
    quantity: '0,5 Stk.',
    price: '120,00 EUR',
    amount: '60,00 EUR',
    fees: [{ label: 'Fremdkosten', amount: '-1,00 EUR' }],
    total: '-61,00 EUR',
    booked: '-61,00 EUR',
    valueDate: '2025-06-04',
  },
  'verkauf-2025-09': {
    title: 'WERTPAPIERABRECHNUNG',
    overview: 'Market-Order SELL am 10.09.2025 um 08:20 (Europe/Berlin).',
    date: '10.09.2025',
    ref: 'aaaa-2222',
    name: 'Beispiel ETF',
    isin: 'IE00BSPL0011',
    quantity: '0,25 Stk.',
    price: '140,00 EUR',
    amount: '35,00 EUR',
    fees: [
      { label: 'Fremdkosten', amount: '-1,00 EUR' },
      { label: 'Kapitalertragsteuer', amount: '-1,20 EUR' },
      { label: 'Solidaritätszuschlag', amount: '-0,06 EUR' },
    ],
    total: '32,74 EUR',
    booked: '32,74 EUR',
    valueDate: '2025-09-12',
  },
  'sparplan-2025-06': {
    title: 'WERTPAPIERABRECHNUNG SPARPLAN',
    order: 'SPARPLAN',
    overview: 'Sparplanausführung am 16.06.2025 an der Beispielbörse.',
    date: '16.06.2025',
    ref: 'aaaa-3333',
    name: 'Beispiel ETF',
    isin: 'IE00BSPL0011',
    quantity: '0,416667 Stk.',
    price: '120,00 EUR',
    amount: '50,00 EUR',
    fees: [],
    total: '50,00 EUR',
    booked: '-50,00 EUR',
    valueDate: '2025-06-18',
  },
  'saveback-2025-07': {
    title: 'WERTPAPIERABRECHNUNG SAVEBACK',
    order: 'SAVEBACK',
    overview: 'Ausführung von Saveback am 02.07.2025 an der Beispielbörse.',
    date: '02.07.2025',
    ref: 'aaaa-4444',
    name: 'Beispiel ETF',
    isin: 'IE00BSPL0011',
    quantity: '0,121951 Stk.',
    price: '123,00 EUR',
    amount: '15,00 EUR',
    fees: [],
    total: '15,00 EUR',
    booked: '-15,00 EUR',
    valueDate: '2025-07-04',
  },
  'roundup-2025-07': {
    title: 'WERTPAPIERABRECHNUNG ROUND UP',
    order: 'ROUND UP',
    overview: 'Ausführung von Round up am 07.07.2025 an der Beispielbörse.',
    date: '07.07.2025',
    ref: 'aaaa-5555',
    name: 'Beispiel ETF',
    isin: 'IE00BSPL0011',
    quantity: '0,0325 Stk.',
    price: '123,00 EUR',
    amount: '4,00 EUR',
    fees: [],
    total: '4,00 EUR',
    booked: '-4,00 EUR',
    valueDate: '2025-07-09',
  },
  // Altes Layout: Spalte KURS, Namenszusatz unter dem Namen, Beschriftungen ab x 329, Buchung mit VALUTA.
  'alt-kauf-2019-03': {
    old: true,
    title: 'WERTPAPIERABRECHNUNG',
    overview: 'Market-Order Kauf am 12.03.2019, um 08:40 Uhr (Europe/Berlin) an der Beispielbörse.',
    date: '12.03.2019',
    ref: 'bbbb-1111',
    name: 'Muster AG',
    addition: 'Inhaber-Aktien o.N.',
    isin: 'DE000MSTR014',
    quantity: '2 Stk.',
    price: '50,00 EUR',
    amount: '100,00 EUR',
    fees: [{ label: 'Fremdkosten', amount: '-1,00 EUR' }],
    total: '-101,00 EUR',
    booked: '-101,00 EUR',
    valueDate: '2019-03-14',
  },
  'alt-verkauf-2019-11': {
    old: true,
    title: 'WERTPAPIERABRECHNUNG',
    overview: 'Market-Order Verkauf am 05.11.2019, um 08:30 Uhr (Europe/Berlin) an der Beispielbörse.',
    date: '05.11.2019',
    ref: 'bbbb-2222',
    name: 'Muster AG',
    addition: 'Inhaber-Aktien o.N.',
    isin: 'DE000MSTR014',
    quantity: '1 Stk.',
    price: '60,00 EUR',
    amount: '60,00 EUR',
    fees: [{ label: 'Fremdkosten', amount: '-1,00 EUR' }],
    total: '59,00 EUR',
    booked: '59,00 EUR',
    valueDate: '2019-11-07',
  },
};

// Dividende: Ertrag, Zwischensummen, Steuern und Buchung. Das neue Layout nutzt Punkt als Dezimaltrennzeichen,
// das alte Komma; im alten Layout steht die ISIN mit Präfix und der Beleg hat nur eine Seite.
interface DividendData {
  old?: boolean;
  title: string;
  overview: string;
  bookingDate: string;    // TT.MM.JJJJ, Datum und Wertstellung
  name: string;
  addition?: string;      // zweite Namenszeile (altes Layout)
  isin: string;
  quantity: string;
  yieldPerShare: string;
  gross: string;
  withholding: string;
  subtotalUsd: string;
  rate: string;
  subtotalEur: string;
  fees: Fee[];
  total: string;
  booked: string;
}

const DIVIDEND_NEW: DividendData = {
  title: 'DIVIDENDE',
  overview: 'Dividende mit Ex-Datum 26.06.2025.',
  bookingDate: '01.07.2025',
  name: 'Musterwerk Inc.',
  isin: 'US00MUST0015',
  quantity: '4.5 Stücke',
  yieldPerShare: '0.60 USD',
  gross: '2.70 USD',
  withholding: '-0.41 USD',
  subtotalUsd: '2.29 USD',
  rate: '1.145 USD/EUR',
  subtotalEur: '2.00 EUR',
  fees: [
    { label: 'Kapitalertragsteuer', amount: '-0.20 EUR', rate: '1.145 USD/EUR' },
    { label: 'Fremdkosten', amount: '-0.01 EUR' },
  ],
  total: '1.79 EUR',
  booked: '1.79 EUR',
};

const DIVIDEND_OLD: DividendData = {
  old: true,
  title: 'DIVIDENDE',
  overview: 'Dividende mit dem Ex-Tag 28.05.2019.',
  bookingDate: '03.06.2019',
  name: 'Musterwerk Inc.',
  addition: 'Registered Shares DL -,25',
  isin: 'US00MUST0015',
  quantity: '2 Stk.',
  yieldPerShare: '1,15 USD',
  gross: '2,30 USD',
  withholding: '-0,35 USD',
  subtotalUsd: '1,95 USD',
  rate: '1,3000 EUR/USD',
  subtotalEur: '1,50 EUR',
  fees: [{ label: 'Kapitalertragsteuer', amount: '-0,15 EUR' }],
  total: '1,35 EUR',
  booked: '1,35 EUR',
};

// Zeile mit Beschriftung links und rechtsbündigem Betrag, optional Text in der Preisspalte.
function line(c: Canvas, k: Columns, left: string, right?: string, middle?: string): void {
  c.text(k.name, left);
  if (middle !== undefined) c.text(k.price, middle);
  if (right !== undefined) c.right(k.right, right);
}

// GESAMT steht in der Preisspalte, nicht am Zeilenanfang.
function total(c: Canvas, k: Columns, label: string, amount: string): void {
  c.text(k.price, label);
  c.right(k.right, amount);
}

// Kopf: Bank und Anschrift in einer Zeile, darunter links die Adresse und rechts Beschriftung und Wert je Zeile.
function pageHead(c: Canvas, k: Columns, labels: [string, string][]): void {
  c.at(800);
  c.text(k.head[0], 'TRADE REPUBLIC BANK GMBH', 7);
  c.text(k.head[1], 'BEISPIELALLEE 1-3', 7);
  c.text(k.head[2], '12345 MUSTERSTADT', 7);
  const address = ['Erika Beispiel', 'Musterweg 11', '12345 Musterstadt'];
  c.at(745);
  for (let i = 0; i < Math.max(address.length, labels.length); i++) {
    if (address[i] !== undefined) c.text(k.head[0] + 2, address[i]!);
    const label = labels[i];
    if (label !== undefined) {
      c.text(k.label, label[0], 7);
      c.right(k.right, label[1], 7);
    }
    c.down(12);
  }
}

// Fußzeile in vier Spalten; Hausnummer und Postleitzahl stehen in der Stückspalte der Listen.
function pageFoot(c: Canvas, k: Columns, last?: string): void {
  c.at(70);
  const rows = [
    ['Trade Republic Bank GmbH', 'www.beispiel.example', 'Sitz der Gesellschaft: Musterstadt', 'Geschäftsführer'],
    ['Beispielallee 1-3', '', 'AG Musterstadt HRB 123456 B', 'Max Muster'],
    ['12345 Musterstadt', '', 'USt-ID DE000000000', 'Mia Muster'],
  ];
  for (const row of rows) {
    row.forEach((text, i) => { if (text !== '') c.text(k.foot[i]!, text, 6); });
    c.down(9);
  }
  if (last !== undefined) c.text(k.foot[0], last, 6);
}

// Schlusssätze unter der Buchung.
function remarks(c: Canvas, k: Columns): void {
  for (const text of ['Diese Abrechnung wird maschinell erstellt und daher nicht unterschrieben.', 'Dieser Beleg ist ein erfundenes Beispiel ohne echte Daten.']) {
    c.down(12);
    c.text(k.name, text, 7);
  }
}

// BUCHUNG: Spaltenkopf, darunter IBAN, Wertstellung und Betrag in einer Zeile.
function booking(c: Canvas, k: Columns, day: string, amount: string): void {
  c.down(28);
  c.text(k.name, 'BUCHUNG', 9);
  c.down(14);
  line(c, k, 'VERRECHNUNGSKONTO', 'BETRAG', k.valueWord);
  c.down(14);
  line(c, k, TR_IBAN, amount, day);
}

async function buildTrade(d: TradeData): Promise<Fixture> {
  const k = d.old ? OLD_COLUMNS : NEW_COLUMNS;
  const c = await Canvas.create();
  const order: [string, string][] = d.order === undefined
    ? [[d.old ? 'ORDER' : 'AUFTRAG', 'cccc-9999'], ['AUSFÜHRUNG', d.ref]]
    : [['AUSFÜHRUNG', d.ref], [d.order, 'cccc-9999']];
  pageHead(c, k, [['SEITE', '1 von 1'], ['DATUM', d.date], ...order, ['DEPOT', DEPOT_NUMBER]]);

  c.at(650);
  c.right(k.right, d.title, 11);
  c.down(30);
  c.text(k.name, 'ÜBERSICHT', 9);
  c.down(14);
  c.text(k.name, d.overview);
  c.down(12);
  c.text(k.name, 'Der Kontrahent der Transaktion ist die Beispiel Bank AG.');

  c.down(24);
  c.text(k.name, 'POSITION', 7);
  c.text(k.qty, 'ANZAHL', 7);
  c.text(k.price, d.old ? 'KURS' : d.order === undefined ? 'PREIS' : 'DURCHSCHNITTSKURS', 7);
  c.right(k.right, 'BETRAG', 7);
  c.down(14);
  c.text(k.name, d.name);
  c.text(k.qty, d.quantity);
  c.text(k.price, d.price);
  c.right(k.right, d.amount);
  if (d.addition !== undefined) {
    c.down(12);
    c.text(k.name, d.addition);
  }
  c.down(12);
  c.text(k.name, `ISIN: ${d.isin}`);
  c.down(14);
  total(c, k, 'GESAMT', d.amount);

  if (d.fees.length > 0) {
    c.down(28);
    c.text(k.name, 'ABRECHNUNG', 9);
    c.down(14);
    line(c, k, 'POSITION', 'BETRAG');
    for (const fee of d.fees) {
      c.down(14);
      line(c, k, fee.label, fee.amount);
    }
    c.down(14);
    total(c, k, 'GESAMT', d.total);
  }

  booking(c, k, d.old ? dmy(d.valueDate) : d.valueDate, d.booked);
  remarks(c, k);
  pageFoot(c, k, d.old ? `ABCD / ${d.date} / 12345678 / ${d.ref}` : undefined);
  return renderFixture(c);
}

async function buildDividend(d: DividendData): Promise<Fixture> {
  const k = d.old ? OLD_COLUMNS : DIVIDEND_COLUMNS;
  const c = await Canvas.create();
  const labels = (page: number): [string, string][] => [
    ['SEITE', `${page} von ${d.old ? 1 : 2}`], ['DATUM', d.bookingDate], ['DEPOT', DEPOT_NUMBER],
  ];
  pageHead(c, k, labels(1));

  c.at(650);
  c.right(k.right, d.title, 11);
  c.down(30);
  c.text(k.name, 'ÜBERSICHT', 9);
  c.down(14);
  c.text(k.name, d.overview);

  c.down(24);
  c.text(k.name, 'POSITION', 7);
  c.text(k.qty, 'ANZAHL', 7);
  c.text(k.price, 'ERTRAG', 7);
  c.right(k.right, 'BETRAG', 7);
  c.down(14);
  c.text(k.name, d.name);
  c.right(k.right, d.gross);
  // Neues Layout: Stück und Ertrag stehen eine Zeile unter dem Namen.
  if (!d.old) c.down(12);
  c.text(k.qty, d.quantity);
  c.text(k.price, d.yieldPerShare);
  if (d.addition !== undefined) {
    c.down(12);
    c.text(k.name, d.addition);
  }
  c.down(12);
  c.text(k.name, d.old ? `ISIN: ${d.isin}` : d.isin);
  c.down(14);
  total(c, k, 'GESAMT', d.gross);

  c.down(28);
  c.text(k.name, 'ABRECHNUNG', 9);
  c.down(14);
  line(c, k, 'POSITION', 'BETRAG');
  c.down(14);
  line(c, k, 'Quellensteuer für US-Emittenten', d.withholding);
  c.down(14);
  line(c, k, 'Zwischensumme', d.subtotalUsd);
  c.down(14);
  line(c, k, 'Zwischensumme', d.subtotalEur, d.rate);
  for (const fee of d.fees) {
    c.down(14);
    line(c, k, fee.label, fee.amount, fee.rate);
  }
  c.down(14);
  total(c, k, 'GESAMT', d.total);

  booking(c, k, d.bookingDate, d.booked);
  remarks(c, k);
  pageFoot(c, k);

  if (!d.old) {
    // Zweite Seite mit Steuerdetails; der Leser liest sie nicht.
    c.addPage();
    pageHead(c, k, labels(2));
    c.at(650);
    c.text(k.name, 'STEUERLICHE DETAILS', 9);
    c.down(14);
    line(c, k, 'Zwischensumme', '7,77 EUR', '1.145 EUR/USD');
    c.down(14);
    line(c, k, 'Kapitalertragsteuer', '-8,88 EUR');
    pageFoot(c, k);
  }

  return renderFixture(c);
}

// Zinsabrechnung: Zinssätze (x 74) mit Zeitraum (x 253), Erträge je Art und Gesamt; dann die Abschnitte Zinsen
// und Dividende mit Bemessungsgrundlage und Steuern, die Buchung mit IBAN. Seite 2 wird nicht gelesen.
// Zinsen 17,63 EUR, Steuern -4,41 und -0,24 EUR, gebucht 12,98 EUR am 01.07.2025.
async function buildInterest(): Promise<Fixture> {
  const k: Columns = { ...LIST_COLUMNS, price: 342, right: 523 };
  const c = await Canvas.create();
  const labels: [string, string][] = [['DATUM', '01.07.2025'], ['VERRECHNUNGSKONTO', '0000013579']];
  pageHead(c, k, labels);

  c.at(690);
  c.right(k.right, 'ABRECHNUNG ZINSEN', 11);
  c.down(14);
  c.right(k.right, `zum ${dmy('2025-06-30')}`);
  c.down(24);
  c.text(74, 'ÜBERSICHT', 9);
  c.down(14);
  c.text(74, 'RATE', 7);
  c.text(253, 'DATUM', 7);
  c.down(14);
  c.text(74, '2,25%');
  c.text(253, '01.06.2025 - 16.06.2025');
  c.down(14);
  c.text(74, '2,00%');
  c.text(253, '17.06.2025 - 30.06.2025');

  const income = (left: string | null, kind: string, amount: string): void => {
    c.down(14);
    if (left !== null) c.text(74, left);
    c.text(253, kind);
    c.right(k.right, amount);
  };
  c.down(10);
  income('VERMÖGENSWERT', 'ERTRAGSART', 'GESAMT');
  income('Cash', 'Zinsen', '17,63 EUR');
  income('Geldmarkt', 'Dividende', '0,00 EUR');
  income(null, 'Gesamt', '17,63 EUR');

  c.down(28);
  c.text(74, 'ABRECHNUNG - ZINSEN', 9);
  for (const [label, amount] of [['POSITION', 'BETRAG'], ['Besteuerungsgrundlage', '17,63 EUR'], ['Kapitalertragsteuer', '-4,41 EUR'], ['Solidaritätszuschlag', '-0,24 EUR']] as const) {
    c.down(14);
    line(c, k, label, amount);
  }
  c.down(14);
  total(c, k, 'Gesamt', '12,98 EUR');

  c.down(28);
  c.text(74, 'ABRECHNUNG - DIVIDENDE', 9);
  for (const [label, amount] of [['POSITION', 'BETRAG'], ['Besteuerungsgrundlage', '0,00 EUR']] as const) {
    c.down(14);
    line(c, k, label, amount);
  }
  c.down(14);
  total(c, k, 'Gesamt', '0,00 EUR');

  c.down(28);
  c.text(74, 'BUCHUNG', 9);
  c.down(14);
  line(c, k, 'IBAN', 'GUTSCHRIFT NACH STEUERN', 'BUCHUNGSDATUM');
  c.down(14);
  line(c, k, TR_IBAN, '12,98 EUR', '01.07.2025');
  pageFoot(c, k, 'Erstellt am 2025-07-02 08:25:00 Europe/Berlin');
  c.right(k.right, 'Seite 1 von 2', 6);

  c.addPage();
  pageHead(c, k, labels);
  c.at(690);
  c.text(74, 'STEUERLICHE DETAILS', 9);
  c.down(14);
  line(c, k, 'Kapitalertragsteuer', '-8,88 EUR');
  pageFoot(c, k, 'Erstellt am 2025-07-02 08:25:00 Europe/Berlin');
  c.right(k.right, 'Seite 2 von 2', 6);

  return renderFixture(c);
}

// Depotübertrag eingehend: Nummer, Buchung, Name und Anzahl je Position, darunter Namenszusatz und ISIN.
// Eine Summe gibt es nicht. Datum im Kopf.
async function buildTransfer(): Promise<Fixture> {
  const k = OLD_COLUMNS;
  const c = await Canvas.create();
  pageHead(c, k, [['SEITE', '1 von 1'], ['DATUM', '15.01.2020'], ['DEPOT', DEPOT_NUMBER]]);

  c.at(650);
  c.right(k.right, 'DEPOTÜBERTRAG EINGEHEND', 11);
  c.down(30);
  c.text(74, 'ÜBERSICHT', 9);
  c.down(14);
  c.text(74, 'NR.', 7);
  c.text(110, 'BUCHUNG', 7);
  c.text(218, 'WERTPAPIER', 7);
  c.right(k.right, 'BETRAG', 7);
  c.down(14);
  c.text(74, '1');
  c.text(110, 'Depotübertrag eingehend');
  c.text(218, 'Muster AG');
  c.right(k.right, '2 Stk.');
  c.down(12);
  c.text(218, 'Inhaber-Aktien o.N.');
  c.down(12);
  c.text(218, 'DE000MSTR014');
  c.down(20);
  remarks(c, k);
  pageFoot(c, k, 'ABCD / 15.01.2020 / 12345678 / bbbb-3333');
  return renderFixture(c);
}

// Depotauszug: je Position Stück (Dezimalpunkt), Name, Kurs mit Kursdatum, Kaufwert, Gewinn und Kurswert.
// Der Name kann über mehrere Zeilen gehen; die Folgezeile trägt den Namensrest und das Kursdatum.
interface HoldingData {
  quantity: string;       // gedruckt, Dezimalpunkt
  name: string[];         // Namenszeilen, die erste ist der Name
  price: string;          // Kurs in EUR, Komma
  priceDate: string;      // ISO, Kursdatum
  cost: string;           // Kaufwert
  gain: string;           // Gewinn
  value: string;          // Kurswert, rechtsbündig
  isin: string;
}

interface HoldingsStatement {
  date: string;           // ISO, Stichtag
  positions: HoldingData[];
  total: string;          // Summe in EUR
}

const DEPOT_STATEMENT: HoldingsStatement = {
  date: '2020-03-31',
  positions: [
    { quantity: '0.310007 Stk.', name: ['Beispiel ETF'], price: '100,00', priceDate: '2020-03-28', cost: '28,00', gain: '3,00', value: '31,00', isin: 'IE00BSPL0011' },
    { quantity: '1 Stk.', name: ['Muster AG', 'Inhaber-Aktien', 'o.N.'], price: '45,00', priceDate: '2020-03-28', cost: '50,50', gain: '-5,50', value: '45,00', isin: 'DE000MSTR014' },
  ],
  total: '76,00',
};

// Vermögensübersicht: je Bereich eine Tabelle, Stück mit Komma. Das Kursdatum steht in der Folgezeile, neben dem
// Namenszusatz, der ISIN oder dem Kürzel (rest: Zeilen unter dem Namen).
interface OverviewPosition { quantity: string; name: string; price: string; priceDate: string; rest: string[]; value: string }
interface OverviewArea { label: string; title: string; positions: OverviewPosition[]; total: string }

const OVERVIEW_AREAS: OverviewArea[] = [
  {
    label: 'Wertpapiere', title: 'WERTPAPIERE', total: '295,00',
    positions: [
      { quantity: '1,5 Stk.', name: 'Beispiel ETF', price: '130,00', priceDate: '2025-12-30', rest: ['ISIN: IE00BSPL0011', 'Wertpapierrechnung in Musterland', 'Lagerland: Musterland'], value: '195,00' },
      { quantity: '2 Stk.', name: 'Muster AG', price: '50,00', priceDate: '2025-12-30', rest: ['Inhaber-Aktien o.N.', 'ISIN: DE000MSTR014'], value: '100,00' },
    ],
  },
  {
    label: 'Private Markets', title: 'PRIVATE MARKETS', total: '105,00',
    positions: [{ quantity: '10 Stk.', name: 'Beispiel Beteiligung', price: '10,50', priceDate: '2025-12-05', rest: ['ISIN: LU00BETG0012'], value: '105,00' }],
  },
  {
    label: 'Crypto Wallet', title: 'CRYPTO WALLET', total: '800,00',
    positions: [{ quantity: '0,01 Stk.', name: 'Bitcoin', price: '80.000,00', priceDate: '2025-12-31', rest: ['BTC'], value: '800,00' }],
  },
];
const OVERVIEW_CASH = '100,00';
const OVERVIEW_TOTAL = '1.300,00';

async function buildDepotStatement(d: HoldingsStatement): Promise<Fixture> {
  const k = LIST_COLUMNS;
  const c = await Canvas.create();
  const labels = (page: number): [string, string][] => [['SEITE', `${page} von 2`], ['DATUM', '06.04.2020'], ['DEPOT', DEPOT_NUMBER]];
  pageHead(c, k, labels(1));

  c.at(690);
  c.right(k.right, 'DEPOTAUSZUG', 11);
  c.down(14);
  c.right(k.right, `zum ${dmy(d.date)}`);
  c.down(24);
  c.text(74, 'POSITIONEN', 9);
  c.down(14);
  // Der Satz über der Tabelle beginnt in der Stückspalte und enthält Ziffern.
  c.text(74, `Übersicht über die Wertpapiere in Ihrem Depot ${DEPOT_NUMBER} zum ${dmy(d.date)}.`);

  c.down(24);
  c.text(74, 'NOMINALE', 6);
  c.text(119, 'WERTPAPIERBEZEICHNUNG', 6);
  c.text(235, 'KURS PRO STÜCK', 6);
  c.text(302, 'KAUFWERT IN EUR', 6);
  c.text(369, 'GEWINN / VERLUST', 6);
  c.right(k.right, 'KURSWERT IN EUR', 6);
  for (const p of d.positions) {
    c.down(16);
    c.text(74, p.quantity, 6);
    c.text(119, p.name[0]!);
    c.text(235, p.price);
    c.text(302, p.cost);
    c.text(369, p.gain);
    c.right(k.right, p.value);
    // Folgezeile: Namensrest, Kursdatum bei x 235 und Gewinn in Prozent.
    c.down(12);
    if (p.name[1] !== undefined) c.text(119, p.name[1]);
    c.text(235, dmy(p.priceDate));
    c.text(369, '6,79%');
    for (const rest of [...p.name.slice(2), `ISIN: ${p.isin}`, 'Lagerland: Musterland']) {
      c.down(12);
      c.text(119, rest);
    }
  }
  pageFoot(c, k, 'ABCD / 1234-abcd');

  // Anzahl und Summe stehen erst auf der zweiten Seite.
  c.addPage();
  c.at(745);
  for (const [label, value] of labels(2)) {
    c.text(k.label, label, 7);
    c.right(k.right, value, 7);
    c.down(12);
  }
  c.down(30);
  c.text(119, `ANZAHL POSITIONEN: ${d.positions.length}`);
  c.right(k.right, `SUMME KURSWERTE: ${d.total} EUR`);
  c.down(30);
  c.text(74, 'Dieser Beleg ist ein erfundenes Beispiel ohne echte Daten.');
  pageFoot(c, k);

  return renderFixture(c);
}

async function buildOverview(): Promise<Fixture> {
  const k = LIST_COLUMNS;
  const c = await Canvas.create();
  pageHead(c, k, [['DATUM', '31.12.2025'], ['DEPOT', DEPOT_NUMBER]]);
  const created = 'Erstellt am 2026-01-02 09:35:46 Europe/Berlin';
  const foot = (page: number): void => {
    pageFoot(c, k, created);
    c.right(k.right, `Seite ${page} von 3`, 6);
  };
  // Ab Seite 2 steht die Kopfzeile in einem Stück in der Stückspalte.
  const nextPage = (): void => {
    c.addPage();
    c.text(74, 'TRADE REPUBLIC BANK GMBH BEISPIELALLEE 1-3 12345 MUSTERSTADT', 7);
    c.at(760);
  };

  c.at(690);
  c.text(74, 'VERMÖGENSÜBERSICHT', 11);
  c.down(14);
  c.text(74, 'zum 31.12.2025');

  // Oben die Summen je Bereich und GESAMT.
  c.down(24);
  c.text(74, 'PORTFOLIO', 7);
  c.right(k.right, 'KURSWERT IN EUR', 7);
  for (const [label, amount] of [...OVERVIEW_AREAS.map((a) => [a.label, a.total] as const), ['Cash', OVERVIEW_CASH] as const]) {
    c.down(14);
    c.text(74, label);
    c.right(k.right, amount);
  }
  c.down(14);
  c.text(74, 'GESAMT');
  c.right(k.right, `${OVERVIEW_TOTAL} EUR`);

  OVERVIEW_AREAS.forEach((a, index) => {
    c.down(28);
    c.text(74, a.title, 9);
    c.down(14);
    c.text(74, `Übersicht über die Wertpapiere in Ihrem Depot ${DEPOT_NUMBER} zum 31.12.2025.`);
    c.down(16);
    c.text(74, 'STK. / NOMINALE', 6);
    c.text(141, 'WERTPAPIERBEZEICHNUNG', 6);
    c.text(365, 'KURS PRO STÜCK', 6);
    c.right(k.right, 'KURSWERT IN EUR', 6);
    a.positions.forEach((p, n) => {
      // Der erste Bereich geht nach seiner ersten Position auf Seite 2 weiter.
      if (index === 0 && n === 1) {
        foot(1);
        nextPage();
      }
      c.down(16);
      c.text(74, p.quantity);
      c.text(141, p.name);
      c.text(365, p.price);
      c.right(k.right, p.value);
      p.rest.forEach((text, r) => {
        c.down(12);
        c.text(141, text);
        if (r === 0) c.text(365, dmy(p.priceDate));
      });
    });
    c.down(16);
    c.text(141, `ANZAHL POSITIONEN: ${a.positions.length}`);
    c.right(k.right, `${a.total} EUR`);
  });

  // Cash hat eine eigene Tabelle ohne Stück und ohne Anzahl.
  c.down(28);
  c.text(74, 'CASH', 9);
  c.down(14);
  c.text(74, 'Übersicht über das Cash in Ihrem Konto zum 31.12.2025.');
  c.down(14);
  c.text(74, 'PRODUKT', 6);
  c.right(k.right, 'SALDO', 6);
  c.down(14);
  c.text(74, 'Cashkonto');
  c.right(k.right, `${OVERVIEW_CASH} EUR`);
  foot(2);

  // Seite 3 ist bis auf Kopf und Fuß leer.
  nextPage();
  foot(3);
  return renderFixture(c);
}

// Zinsabrechnung ohne Satzwechsel: eine Tabelle mit Satz und Zeitraum in der Ertragszeile, ohne Dividende.
// Zinsen 30,00 EUR, Steuern -7,50 und -0,41 EUR, gebucht 22,09 EUR am 01.05.2024.
async function buildInterestFlat(): Promise<Fixture> {
  const k: Columns = { ...LIST_COLUMNS, price: 342, right: 523 };
  const c = await Canvas.create();
  const labels: [string, string][] = [['DATUM', '01.05.2024'], ['VERRECHNUNGSKONTO', '0000013579']];
  pageHead(c, k, labels);

  c.at(690);
  c.right(k.right, 'ABRECHNUNG ZINSEN', 11);
  c.down(14);
  c.right(k.right, `zum ${dmy('2024-04-30')}`);
  c.down(24);
  c.text(74, 'ÜBERSICHT', 9);
  c.down(14);
  c.text(74, 'VERMÖGENSWERT', 7);
  c.text(163, 'ERTRAGSART', 7);
  c.text(253, 'RATE', 7);
  c.text(342, 'DATUM', 7);
  c.right(k.right, 'GESAMT', 7);
  c.down(14);
  c.text(74, 'Cash');
  c.text(163, 'Zinsen');
  c.text(253, '4,00%');
  c.text(342, '01.04.2024 - 30.04.2024');
  c.right(k.right, '30,00 EUR');
  c.down(14);
  total(c, k, 'Gesamt', '30,00 EUR');

  c.down(28);
  c.text(74, 'ABRECHNUNG - ZINSEN', 9);
  for (const [label, amount] of [['POSITION', 'BETRAG'], ['Besteuerungsgrundlage', '30,00 EUR'], ['Kapitalertragsteuer', '-7,50 EUR'], ['Solidaritätszuschlag', '-0,41 EUR']] as const) {
    c.down(14);
    line(c, k, label, amount);
  }
  c.down(14);
  total(c, k, 'Gesamt', '22,09 EUR');

  c.down(28);
  c.text(74, 'BUCHUNG', 9);
  c.down(14);
  line(c, k, 'IBAN', 'GUTSCHRIFT NACH STEUERN', 'BUCHUNGSDATUM');
  c.down(14);
  line(c, k, TR_IBAN, '22,09 EUR', '01.05.2024');
  pageFoot(c, k, 'Erstellt am 03.05.2024, 08:50:02');
  c.right(k.right, 'Seite 1 von 1', 6);

  return renderFixture(c);
}

// Baut einen Beleg (nur Variante "ok").
export async function buildTradeRepublicDepot(name: DepotFixture): Promise<Fixture> {
  if (name === 'depotauszug-2020-03') return buildDepotStatement(DEPOT_STATEMENT);
  if (name === 'vermoegen-2025-12') return buildOverview();
  if (name === 'dividende-2025-07') return buildDividend(DIVIDEND_NEW);
  if (name === 'alt-dividende-2019-06') return buildDividend(DIVIDEND_OLD);
  if (name === 'alt-uebertrag-2020-01') return buildTransfer();
  if (name === 'zinsen-2025-06') return buildInterest();
  if (name === 'zinsen-2024-04') return buildInterestFlat();
  return buildTrade(TRADES[name]);
}
