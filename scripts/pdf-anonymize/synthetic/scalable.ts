import { Canvas, dmy, formatCents, makeIban, printed, renderFixture, type Fixture, type Variant } from './core.ts';

export type ScTxn = { booked: string; value: string; text: string; cents: number; note?: string };
export type ScData = { statementNo: string; from: string; to: string; label: 'Verrechnungskonto' | 'Tagesgeld'; iban: string; openingCents: number; txns: ScTxn[]; closingCents: number };

function withClosing(d: Omit<ScData, 'closingCents'>): ScData {
  const closingCents = d.openingCents + d.txns.reduce((a, t) => a + t.cents, 0);
  return { ...d, closingCents };
}

export const SCALABLE_BROKER: ScData = withClosing({
  statementNo: '4711000123',
  from: '2025-03-01',
  to: '2025-03-31',
  label: 'Verrechnungskonto',
  iban: makeIban('12345678', '0000098765'),
  openingCents: 101457,
  txns: [
    { booked: '2025-03-03', value: '2025-03-03', text: 'Einzahlung Verrechnungskonto', cents: 720000 },
    { booked: '2025-03-10', value: '2025-03-12', text: 'Kauf Beispiel Welt ETF', cents: -30000, note: 'Ausführung 2,5 Stück Kurs 123,40' },
    { booked: '2025-03-17', value: '2025-03-19', text: 'Kauf Muster Global ETF', cents: -6814, note: 'Ausführung 1,2 Stück Kurs 56,78' },
    { booked: '2025-03-21', value: '2025-03-25', text: 'Kauf Beispiel Europa ETF', cents: -7270, note: 'Ausführung 3,1 Stück Kurs 23,45' },
  ],
});

export const SCALABLE_TAGESGELD: ScData = withClosing({
  statementNo: '5520001987',
  from: '2025-03-01',
  to: '2025-03-31',
  label: 'Tagesgeld',
  iban: makeIban('10020030', '0000054321'),
  openingCents: 10141479,
  txns: [
    { booked: '2025-03-01', value: '2025-02-28', text: 'Einzahlung Beispielbank Umbuchung', cents: 150000000 },
    { booked: '2025-03-01', value: '2025-02-28', text: 'Überweisung Musterkonto Miete', cents: -120000 },
    { booked: '2025-03-01', value: '2025-02-28', text: 'Zinsgutschrift Tagesgeld', cents: 21672 },
    { booked: '2025-03-01', value: '2025-02-28', text: 'Kontoführung Muster', cents: -490 },
    { booked: '2025-03-01', value: '2025-02-28', text: 'Überweisung Beispiel Sparen', cents: 3000 },
  ],
});

// Nächster Tag als ISO-Datum, rein rechnerisch (UTC), damit das Ergebnis deterministisch bleibt.
function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const BANK = 'Scalable Capital Bank • Beispielallee 1, 12345 Musterstadt';

function footer(c: Canvas, page: number): void {
  c.at(40);
  c.text(70, BANK);
  c.right(540, `Seite ${page} / 2`);
}

function tableHeader(c: Canvas): void {
  c.text(70, 'Buchung');
  c.text(135, 'Wertstellung');
  c.text(200, 'Beschreibung');
  c.text(500, 'Betrag');
  c.down(16);
}

function txnRow(c: Canvas, t: ScTxn, variant: Variant, index: number): void {
  c.text(70, dmy(t.booked));
  c.text(135, dmy(t.value));
  c.words(200, t.text);
  c.right(540, formatCents(printed(variant, index, t.cents), { sign: 'always', suffix: 'EUR' }));
  c.down(11);
  if (t.note) {
    c.words(185, t.note);
    c.down(11);
  }
  c.down(12);
}

export async function buildScalable(kind: 'broker' | 'tagesgeld', variant: Variant): Promise<Fixture> {
  const d = kind === 'broker' ? SCALABLE_BROKER : SCALABLE_TAGESGELD;
  const c = await Canvas.create();

  // Seite 1: Absender, Adressblock, Kopfdaten, Salden, Umsätze.
  c.at(800);
  c.text(70, BANK);
  c.at(745);
  c.text(70, 'Erika Mustermann');
  c.down(12);
  c.text(70, 'Musterstraße 12');
  c.down(12);
  c.text(70, '12345 Musterstadt');
  c.at(745);
  c.text(445, `Datum ${dmy(nextDay(d.to))}`);
  c.down(12);
  c.text(445, 'Seite 1 / 2');

  c.at(640);
  c.text(70, 'Kontoauszug', 12);
  c.down(18);
  c.text(70, `Zeitraum ${dmy(d.from)} - ${dmy(d.to)}`);
  c.down(14);
  c.text(70, 'Auszug Nr.');
  c.text(180, d.statementNo);
  c.down(12);
  c.text(70, d.label);
  c.text(180, d.iban.replace(/\s/g, ''));
  c.down(12);
  c.text(70, `Kontostand am ${dmy(d.from)}`);
  c.text(205, `${formatCents(d.openingCents, { suffix: 'EUR' })}`);
  c.down(12);
  c.text(70, `Kontostand am ${dmy(d.to)}`);
  c.text(205, `${formatCents(d.closingCents, { suffix: 'EUR' })}`);
  c.down(24);
  tableHeader(c);
  d.txns.forEach((t, i) => txnRow(c, t, variant, i));
  footer(c, 1);

  // Seite 2: Zusammenfassung mit Endsaldo und Hinweisen.
  c.addPage();
  c.at(800);
  c.text(70, 'Kontoauszug', 12);
  c.down(18);
  c.text(70, `Zeitraum ${dmy(d.from)} - ${dmy(d.to)}`);
  c.down(24);
  c.text(70, 'Zusammenfassung');
  c.down(14);
  c.text(70, `zum ${dmy(d.to)}`);
  c.text(415, 'Kontostand');
  c.right(540, formatCents(d.closingCents, { suffix: 'EUR' }));
  c.down(30);
  c.words(70, 'Dieser Kontoauszug ist ein erfundenes Beispiel ohne echte Daten.');
  c.down(12);
  c.words(70, 'Alle Beträge sind in Euro angegeben, Umsätze erscheinen in der Reihenfolge ihrer Buchung.');
  footer(c, 2);

  if (variant === 'truncated') c.keepPages(1);
  return renderFixture(c);
}
