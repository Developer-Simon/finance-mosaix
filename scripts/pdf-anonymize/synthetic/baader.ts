import { Canvas, dmy, renderFixture, type Fixture } from './core.ts';

// Erfundene Belege der Baader Bank (Broker scalable): Wertpapierabrechnung (Kauf, Storno), Fusion,
// Depotausgang. Alle Daten sind erfunden. Gebaut wird nur die Variante "ok"; abgeschnittene oder
// falsche Belege entstehen in den Tests aus den Zeilen.

export type BaaderFixture = 'baader-kauf-2017-06' | 'baader-storno-2017-06' | 'baader-fusion-2020-11' | 'baader-ausgang-2021-12';

const BANK = 'Baader Bank AG';
const DEPOT_NUMBER = '3456789012';
// Gedruckt ist die Kontonummer, keine IBAN.
const ACCOUNT = '1122334455';

// Kopf rechts ab x 415: Seite, Datum, Depot-Nr. und Referenz-Nr.; die Bank steht links, außer bei Abrechnungen.
function header(c: Canvas, ref: string, day: string, pages: number, bank: boolean): void {
  c.at(800);
  if (bank) c.text(65, BANK, 7);
  c.text(415, 'Scalable Capital GmbH', 7);
  for (const text of [
    `Seite 1/${pages}`, 'Musterstadt', day, 'Kunden-Nr.: 1234567', `Depot-Nr.: ${DEPOT_NUMBER}`, 'Rechnungs-Nr.: 7654321', `Referenz-Nr.: ${ref}`,
  ]) {
    c.down(11);
    c.text(415, text, 7);
  }
  c.at(760);
  c.text(65, 'Erika Beispiel');
  c.down(22);
  c.text(65, '12345 Musterstadt');
}

// Fuß: Hinweise und Anschrift, rechts der Formularcode in derselben Zeile.
function footer(c: Canvas, code: string): void {
  c.at(60);
  c.text(64, 'Vermittelt und verwaltet für Rechnung der Baader Bank Aktiengesellschaft', 6);
  c.down(9);
  c.text(64, 'T 01234 56 789* • post@beispiel.example', 6);
  c.right(560, code, 6);
}

// Zeile mit Betrag: Beschriftung links, "EUR" und Zahl als eigene Texte; Steuern tragen das Minus am Ende.
function amount(c: Canvas, label: string, value: string, minus = false): void {
  c.text(65, label);
  c.text(418, 'EUR');
  c.right(minus ? 526 : 530, minus ? `${value} -` : value);
}

// Kauf oder Storno: Titel mit Zusatz KOPIE und optional STORNO rechts, Wertpapierblock, Kurswert, Abschluss,
// darunter die Details zur Ausführung.
async function buildBuy(ref: string, storno: boolean): Promise<Fixture> {
  const c = await Canvas.create();
  header(c, ref, '07.06.2017', 1, false);

  c.at(640);
  c.text(65, 'Wertpapierabrechnung: Kauf', 11);
  c.text(415, 'KOPIE', 9);
  if (storno) c.text(476, 'STORNO', 9);
  c.down(20);
  c.text(65, 'Auftragsdatum:');
  c.text(136, '05.06.2017');
  c.text(205, 'Ausführungsplatz: BEISPIELBÖRSE');
  c.down(12);
  c.text(65, 'Auftragszeit:');
  c.text(136, '08:01:02:03');

  c.down(24);
  c.text(65, 'Nominale');
  c.text(205, 'ISIN: IE00BSPL0011');
  c.text(315, 'WKN: BSPL00');
  c.text(418, 'Kurs');
  c.down(14);
  c.text(65, 'STK 12,5');
  c.text(206, 'Beispiel ETF');
  c.text(418, 'EUR');
  c.right(530, '18,20');
  c.down(12);
  c.text(206, 'Registered Shares o.N.');
  c.down(24);
  amount(c, 'Kurswert', '227,50');
  c.down(20);
  amount(c, `Zu Lasten Konto ${ACCOUNT}`, '227,50');
  c.text(306, 'Valuta: 08.06.2017');

  c.down(30);
  c.text(65, 'Details zur Ausführung:');
  c.down(14);
  c.text(65, 'Handelstag');
  c.text(146, 'Handelsuhrzeit');
  c.down(12);
  c.text(65, '06.06.2017');
  c.text(146, '08:04:05:06');
  c.down(14);
  c.text(65, 'Verwahrart:');
  c.text(146, 'Wertpapierrechnung');
  footer(c, 'ABRECHNUNG-000.003');
  return renderFixture(c);
}

// Fusion: Ausbuchung von Alt Fonds, Einbuchung von Neu Fonds, Umrechnungskurs, Steuerzeilen mit Minus, Belastung.
// Seite 2 enthält weitere Beträge zur Steuer, die nicht gelesen werden.
async function buildFusion(): Promise<Fixture> {
  const c = await Canvas.create();
  const security = (isin: string, wkn: string, name: string): void => {
    c.down(14);
    c.text(65, 'Nominale');
    c.text(200, `ISIN: ${isin}`);
    c.text(313, `WKN: ${wkn}`);
    c.down(14);
    c.text(65, 'STK 100');
    c.text(200, name);
    c.down(12);
    c.text(200, 'Actions au Porteur o.N.');
  };
  header(c, '900003', '25.11.2020', 2, true);

  c.at(640);
  c.text(65, 'Kapitalmaßnahme', 11);
  c.down(16);
  c.text(65, 'Fusion / Zusammenlegung', 9);
  c.down(30);
  c.text(65, `Ausbuchung aus Depot ${DEPOT_NUMBER} per 20.11.2020`);
  security('LU00ALTE0018', 'ALTE00', 'Alt Fonds');
  c.down(24);
  c.text(65, `Einbuchung in Depot ${DEPOT_NUMBER} per 20.11.2020`);
  security('LU00NEUE0019', 'NEUE00', 'Neu Fonds');

  c.down(24);
  c.text(65, 'Verhältnis:');
  c.text(200, '1 : 1');
  c.down(14);
  c.text(65, 'Devisenkurs:');
  c.text(200, 'EUR/USD');
  c.text(248, '1,2000000');
  c.down(14);
  amount(c, 'Kapitalertragsteuer', '40,00', true);
  c.down(14);
  amount(c, 'Solidaritätszuschlag', '2,20', true);
  c.down(20);
  c.text(65, `Zu Lasten Konto ${ACCOUNT}`);
  c.text(314, 'Valuta: 24.11.2020 EUR');
  c.right(530, '42,20');
  footer(c, 'KAPITAL-000.002');

  c.addPage();
  c.at(800);
  c.text(65, 'Fusion / Zusammenlegung', 9);
  c.down(14);
  c.text(65, 'Fortsetzung:');
  c.text(122, 'Seite 2/2');
  c.down(20);
  c.text(65, 'Verrechnungstopf');
  c.text(364, 'EUR');
  c.right(450, '1.500,00 -');
  c.text(469, 'EUR');
  c.right(560, '0,00');
  c.down(14);
  amount(c, 'Kapitalertragsteuer 25 %', '40,00', true);
  c.down(20);
  c.text(65, 'Ausbuchung');
  c.down(14);
  c.text(65, 'Stück');
  c.text(137, '100');
  c.text(174, 'Alt Fonds');
  footer(c, 'KAPITAL-000.002');
  return renderFixture(c);
}

// Depotausgang über zwei Seiten; Handelstag und Valuta stehen rechts neben Verwahrart und Lagerstelle.
async function buildAusgang(): Promise<Fixture> {
  const c = await Canvas.create();
  const security = (isin: string, wkn: string, stk: string, name: string): void => {
    c.down(24);
    c.text(65, 'Nominale');
    c.text(184, `ISIN: ${isin}`);
    c.text(395, `WKN: ${wkn}`);
    c.down(14);
    c.text(65, `STK ${stk}`);
    c.text(184, name);
    c.down(12);
    c.text(184, 'Registered Shares o.N.');
    for (const [label, value, right, day] of [
      ['Verwahrart:', 'Wertpapierrechnung', 'Handelstag:', '2021-12-03'],
      ['Lagerstelle:', '1234', 'Valuta:', '2021-12-06'],
    ] as const) {
      c.down(12);
      c.text(65, label);
      c.text(184, value);
      c.text(410, right);
      c.right(540, dmy(day));
    }
    c.down(12);
    c.text(65, 'Lagerland:');
    c.text(184, 'Musterland');
  };

  header(c, '900004', '05.12.2021', 2, true);
  c.at(640);
  c.text(65, 'Depotausgang', 11);
  security('IE00BSPL0011', 'BSPL00', '140,125', 'Beispiel ETF');
  footer(c, 'AUSLIEFERUNG-000.001');

  c.addPage();
  c.at(800);
  c.text(65, 'Depotausgang', 11);
  c.down(16);
  c.text(65, 'Fortsetzung:');
  c.text(122, 'Seite 2/2');
  security('DE000MSTR014', 'MSTR01', '25', 'Muster AG');
  footer(c, 'AUSLIEFERUNG-000.001');
  return renderFixture(c);
}

// Baut einen Beleg (nur Variante "ok").
export async function buildBaader(name: BaaderFixture): Promise<Fixture> {
  if (name === 'baader-kauf-2017-06') return buildBuy('900001', false);
  if (name === 'baader-storno-2017-06') return buildBuy('900002', true);
  if (name === 'baader-fusion-2020-11') return buildFusion();
  return buildAusgang();
}
