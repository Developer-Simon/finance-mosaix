import { Canvas, dmy, formatCents, groupIban, makeIban, printed, renderFixture, type Fixture, type Variant } from './core.ts';

export type Txn = { date: string; kind: 'Lastschrift' | 'Überweisung' | 'Übertrag'; party: string; text: string; cents: number; ref: string; iban?: string };
export type Statement = { nr: number; stand: string; openingDate: string; openingCents: number; txns: Txn[]; closingCents: number };

// Endsaldo aus Anfang und Umsätzen, nie von Hand eingetragen.
function withClosing(base: Omit<Statement, 'closingCents'>): Statement {
  return { ...base, closingCents: base.openingCents + base.txns.reduce((sum, t) => sum + t.cents, 0) };
}

export const COMDIRECT_MARCH: Statement = withClosing({
  nr: 3,
  stand: '2025-04-01',
  openingDate: '2025-03-01',
  openingCents: 100000,
  txns: [
    { date: '2025-03-03', kind: 'Lastschrift', party: 'Stadtwerke Musterhaus', text: 'Abschlag 03/2025', cents: -6430, ref: 'TEST000101' },
    { date: '2025-03-05', kind: 'Überweisung', party: 'Beispiel GmbH', text: 'Gehalt 03/2025', cents: 210000, ref: 'TEST000102' },
    { date: '2025-03-12', kind: 'Lastschrift', party: 'Bäckerei Beispiel', text: 'Kartenzahlung 12,40 EUR', cents: -1240, ref: 'TEST000103' },
    { date: '2025-03-20', kind: 'Überweisung', party: 'Beispiel Verwaltung', text: 'Miete 03/2025', cents: -85000, ref: 'TEST000104' },
    { date: '2025-03-21', kind: 'Übertrag', party: 'Erika Mustermann', text: 'Umbuchung Rücklage', cents: 12500000, ref: 'TEST000105' },
    { date: '2025-03-31', kind: 'Übertrag', party: 'Erika Mustermann', text: 'Umbuchung Rücklage zurück', cents: -12500000, ref: 'TEST000106' },
  ],
});

export const COMDIRECT_APRIL: Statement = withClosing({
  nr: 4,
  stand: '2025-05-01',
  openingDate: '2025-04-01',
  openingCents: COMDIRECT_MARCH.closingCents,
  txns: [
    { date: '2025-04-02', kind: 'Überweisung', party: 'Beispiel GmbH', text: 'Gehalt 04/2025', cents: 210000, ref: 'TEST000201' },
    { date: '2025-04-04', kind: 'Überweisung', party: 'Beispiel Verwaltung', text: 'Miete 04/2025', cents: -85000, ref: 'TEST000202' },
    { date: '2025-04-15', kind: 'Lastschrift', party: 'Bäckerei Beispiel', text: 'Kartenzahlung 18,50 EUR', cents: -1850, ref: 'TEST000203' },
  ],
});

const TAGESGELD_MARCH: Statement = withClosing({
  nr: 3,
  stand: '2025-04-01',
  openingDate: '2025-03-01',
  openingCents: 500000,
  txns: [{ date: '2025-03-31', kind: 'Überweisung', party: 'Beispiel Bank', text: 'Zinsgutschrift 03/2025', cents: 410, ref: 'TEST000110' }],
});

const TAGESGELD_APRIL: Statement = withClosing({
  nr: 4,
  stand: '2025-05-01',
  openingDate: '2025-04-01',
  openingCents: TAGESGELD_MARCH.closingCents,
  txns: [],
});

const DEPOT_CENTS = 300000;
const GIRO_IBAN = makeIban('37040044', '0532013000');
const TAGESGELD_IBAN = makeIban('37040044', '0532013001');

export const COMDIRECT_MAY: Statement = withClosing({
  nr: 5,
  stand: '2025-06-01',
  openingDate: '2025-05-01',
  openingCents: COMDIRECT_APRIL.closingCents,
  txns: [
    { date: '2025-05-05', kind: 'Überweisung', party: 'Beispiel GmbH', text: 'Gehalt 05/2025', cents: 210000, ref: 'TEST000301' },
    { date: '2025-05-08', kind: 'Lastschrift', party: 'Bäckerei Beispiel', text: 'Kartenzahlung 3,20 EUR', cents: -320, ref: 'TEST000302' },
    { date: '2025-05-08', kind: 'Lastschrift', party: 'Bäckerei Beispiel', text: 'Kartenzahlung 3,20 EUR', cents: -320, ref: 'TEST000302' },
    { date: '2025-05-20', kind: 'Übertrag', party: 'Erika Mustermann', text: 'Sparen', cents: -50000, ref: 'TEST000303', iban: TAGESGELD_IBAN },
  ],
});

const TAGESGELD_MAY: Statement = withClosing({
  nr: 5,
  stand: '2025-06-01',
  openingDate: '2025-05-01',
  openingCents: TAGESGELD_APRIL.closingCents,
  txns: [
    { date: '2025-05-21', kind: 'Übertrag', party: 'Erika Mustermann', text: 'Sparen', cents: 50000, ref: 'TEST000304', iban: GIRO_IBAN },
    { date: '2025-05-31', kind: 'Überweisung', party: 'Beispiel Bank', text: 'Zinsgutschrift 05/2025', cents: 410, ref: 'TEST000305' },
  ],
});

// Fantasie-IBAN je Partei, deterministisch aus dem Namen.
function partyIban(party: string): string {
  const account = [...party].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 10_000_000_000, 7);
  return makeIban('50010517', String(account).padStart(10, '0'));
}

// Fester Wert aus dem Umsatz, sonst die Fantasie-IBAN der Partei.
function txnIban(t: Txn): string {
  return t.iban ?? partyIban(t.party);
}

function pageHead(c: Canvas, s: Statement, page: number): void {
  c.at(815);
  c.words(55, `Finanzreport Nr. ${s.nr} per ${dmy(s.stand)} - Seite ${page}`);
  c.at(803);
  c.words(55, 'Kundennummer');
  c.words(130, '123 4567890');
  c.at(775);
}

function letter(c: Canvas, s: Statement): void {
  c.at(800);
  c.words(60, 'comdirect', 10);
  c.down(12);
  c.words(60, 'comdirect Beispielweg 1 12345 Musterstadt');
  c.at(740);
  c.words(60, 'Erika Mustermann');
  c.down(12);
  c.words(60, 'Musterstraße 12');
  c.down(12);
  c.words(60, '12345 Musterstadt');
  c.at(680);
  c.words(60, 'Kundennummer: 123 4567890');
  c.at(650);
  c.words(60, `Finanzreport Nr. ${s.nr} per ${dmy(s.stand)}`);
  c.words(520, dmy(s.stand));
  c.at(600);
  c.words(60, 'Anbei erhalten Sie Ihren Finanzreport mit allen Umsätzen dieses Zeitraums.');
  c.down(12);
  c.words(60, 'Bitte bewahren Sie diesen Report sorgfältig auf.');
}

function overviewRow(c: Canvas, name: string, iban: string | undefined, cents: number): void {
  c.words(60, name);
  if (iban !== undefined) {
    groupIban(iban)
      .split(' ')
      .forEach((group, i) => c.words(260 + i * 35, group));
  }
  c.right(565, formatCents(cents, { sign: 'always' }));
}

function overview(c: Canvas, s: Statement, tagesgeld: Statement): void {
  c.words(60, 'Kontoübersicht', 10);
  c.down(15);
  c.words(60, 'Ihre aktuellen Salden');
  c.words(260, 'IBAN');
  c.right(565, 'Saldo in EUR');
  c.down(17);
  overviewRow(c, 'Girokonto', GIRO_IBAN, s.closingCents);
  c.down(17);
  overviewRow(c, 'Tagesgeld PLUS-Konto', TAGESGELD_IBAN, tagesgeld.closingCents);
  c.down(17);
  overviewRow(c, 'Depot', undefined, DEPOT_CENTS);
  c.down(17);
  c.words(60, `Gesamtsaldo ${dmy(s.stand)}`);
  c.right(565, formatCents(s.closingCents + tagesgeld.closingCents + DEPOT_CENTS, { sign: 'always' }));
  c.down(30);
}

// Zweizeiliger Spaltenkopf; danach steht der Cursor auf der zweiten Zeile.
function columnHeader(c: Canvas, withSaldo: boolean): void {
  c.words(60, 'Buchungstag');
  c.words(120, 'Vorgang');
  c.words(190, 'Auftraggeber/Empfänger');
  c.words(310, 'Buchungstext');
  c.words(520, 'Ausgang');
  c.down(11);
  c.words(60, 'Valuta');
  c.words(120, 'Referenz');
  c.words(190, 'IBAN/BIC');
  c.words(520, 'Eingang');
  if (withSaldo) c.down(17);
}

// Drei Zeilen je Umsatz; die Zahl im Betrag ist der gedruckte Wert.
function txn(c: Canvas, t: Txn, shown: number): void {
  c.words(60, dmy(t.date));
  c.words(120, t.kind);
  c.words(190, t.party);
  c.words(310, t.text);
  c.right(565, formatCents(shown, { sign: 'always' }));
  c.down(11);
  c.words(60, dmy(t.date));
  c.words(120, t.cents < 0 ? 'Belastung' : 'Gutschrift');
  c.words(190, groupIban(txnIban(t)));
  c.words(310, 'End-to-End-Ref.:');
  c.down(11);
  c.words(120, t.ref);
  c.words(310, 'NOTPROVIDED');
  c.down(17);
}

function saldoLine(c: Canvas, label: string, date: string, cents: number): void {
  c.words(60, `${label} ${dmy(date)}`);
  c.right(565, formatCents(cents, { sign: 'always' }));
  c.down(17);
}

function tagesgeldSection(c: Canvas, tg: Statement): void {
  c.words(60, 'Tagesgeld PLUS-Konto');
  c.down(13);
  columnHeader(c, true);
  saldoLine(c, 'Alter Saldo', tg.openingDate, tg.openingCents);
  for (const t of tg.txns) txn(c, t, t.cents);
  saldoLine(c, 'Neuer Saldo', tg.stand, tg.closingCents);
}

const MONTHS = {
  march: { s: COMDIRECT_MARCH, tg: TAGESGELD_MARCH },
  april: { s: COMDIRECT_APRIL, tg: TAGESGELD_APRIL },
  may: { s: COMDIRECT_MAY, tg: TAGESGELD_MAY },
} as const;

export async function buildComdirect(which: keyof typeof MONTHS, variant: Variant): Promise<Fixture> {
  const { s, tg } = MONTHS[which];
  const c = await Canvas.create();

  letter(c, s);

  c.addPage();
  pageHead(c, s, 2);
  overview(c, s, tg);
  c.words(60, 'Girokonto');
  c.words(420, 'Dispositionskredit 0 EUR');
  c.down(13);
  columnHeader(c, true);
  saldoLine(c, 'Alter Saldo', s.openingDate, s.openingCents);
  s.txns.slice(0, 3).forEach((t, i) => txn(c, t, printed(variant, i, t.cents)));

  c.addPage();
  pageHead(c, s, 3);
  columnHeader(c, false);
  c.down(17);
  s.txns.slice(3).forEach((t, i) => txn(c, t, printed(variant, i + 3, t.cents)));
  saldoLine(c, 'Neuer Saldo', s.stand, s.closingCents);
  tagesgeldSection(c, tg);

  c.addPage();
  pageHead(c, s, 4);
  c.words(60, 'Hinweise', 10);
  c.down(20);
  c.words(60, 'Dieser Finanzreport ist ein erfundenes Beispiel ohne echte Daten.');
  c.down(12);
  c.words(60, 'Beträge sind in Euro angegeben, Umsätze erscheinen in der Reihenfolge ihrer Verbuchung.');

  if (variant === 'truncated') c.keepPages(2);
  return renderFixture(c);
}
