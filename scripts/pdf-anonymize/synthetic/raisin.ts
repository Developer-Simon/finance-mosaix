import { Canvas, groupIban, makeIban, renderFixture, type Fixture } from './core.ts';

// Erfundene Einlagebestätigungen (Raisin-ähnlich). Alle Daten sind erfunden.
export type RaisinVariant = 'ok' | 'truncated' | 'term-mismatch';
export interface RaisinData {
  bank: string;
  contractRef: string;
  customerRef: string;
  person: string;
  birth: string;
  iban: string;
  amount: string;
  months: string;
  rate: string;
  start: string;
  maturity: string;
}

const IBAN = makeIban('12345678', '0000024680');

export const RAISIN_60: RaisinData = {
  bank: 'Beispiel Bank',
  contractRef: 'FDA_111_222_333_444',
  customerRef: 'BAC_555_666_777_888',
  person: 'Erika Mustermann',
  birth: '01.02.1980',
  iban: IBAN,
  amount: '25.000,00',
  months: '60',
  rate: '3.1 %',
  start: '04.12.2025',
  maturity: '04.12.2030',
};

// Fälligkeit 02.06.2025: Der Stichtag 01.06.2025 ist ein Sonntag, deshalb der Folgetag.
export const RAISIN_12: RaisinData = {
  bank: 'Muster Bank',
  contractRef: 'FDA_222_333_444_555',
  customerRef: 'BAC_555_666_777_888',
  person: 'Erika Mustermann',
  birth: '01.02.1980',
  iban: IBAN,
  amount: '10.000,00',
  months: '12',
  rate: '2,75 %',
  start: '01.06.2024',
  maturity: '02.06.2025',
};

// Zweisprachige Beschriftung: deutsch (10) mit englischer Zeile (8) 11 pt darunter.
function labelPair(c: Canvas, x: number, y: number, de: string, en: string): void {
  c.at(y);
  c.text(x, de, 10);
  c.at(y - 11);
  c.text(x, en, 8);
}

// Wert (10) 5 pt unter der deutschen Beschriftung.
function value(c: Canvas, x: number, y: number, str: string): void {
  c.at(y - 5);
  c.text(x, str, 10);
}

// 04.12.2030 -> 04.12.2031
function plusOneYear(ddmmyyyy: string): string {
  const year = Number(ddmmyyyy.slice(6));
  return `${ddmmyyyy.slice(0, 6)}${year + 1}`;
}

export async function buildRaisin(data: RaisinData, variant: RaisinVariant): Promise<Fixture> {
  const c = await Canvas.create();

  // Kopf.
  c.at(744);
  c.text(51, 'Einlagebestätigung', 20);
  c.at(717);
  c.text(51, 'Deposit Confirmation', 20);
  c.at(673);
  c.text(51, data.bank, 10);
  c.at(653);
  c.text(464, data.customerRef, 8);
  c.at(642);
  c.text(464, data.contractRef, 8);

  // Persönliche Angaben.
  c.at(625);
  c.text(58, 'Persönliche Angaben', 10);
  c.at(613);
  c.text(58, 'Personal Details', 8);
  labelPair(c, 58, 586, 'Name', 'Name');
  value(c, 313, 586, data.person);
  labelPair(c, 58, 556, 'Geburtsdatum', 'Date of Birth');
  value(c, 313, 556, data.birth);
  labelPair(c, 58, 526, 'IBAN Raisin-Konto', 'IBAN Raisin Bank Account');
  value(c, 313, 526, groupIban(data.iban));

  // Angaben zur Einlage.
  c.at(489);
  c.text(58, 'Angaben zur Einlage', 10);
  c.at(478);
  c.text(58, 'Deposit Details', 8);
  labelPair(c, 58, 459, 'Einlagebetrag in EUR', 'Deposit Amount in EUR');
  value(c, 269, 459, data.amount);
  labelPair(c, 58, 430, 'Laufzeit der Einlage (in Monaten)', 'Term (in months)');
  value(c, 269, 430, data.months);
  labelPair(c, 58, 400, 'Fester Zinssatz', 'Fixed Interest Rate');
  value(c, 269, 400, data.rate);
  labelPair(c, 58, 370, 'Startdatum der Einlage', 'Start Date');
  value(c, 269, 370, data.start);
  if (variant !== 'truncated') {
    const maturity = variant === 'term-mismatch' ? plusOneYear(data.maturity) : data.maturity;
    labelPair(c, 58, 341, 'Fälligkeitsdatum der Einlage', 'Maturity Date');
    value(c, 269, 341, maturity);
  }

  // Fließtext und Fußzeile.
  c.at(271);
  c.text(58, 'Diese Bestätigung wurde am 05.12.2025 erstellt.', 8);
  c.at(56);
  c.text(51, `${data.bank} • Beispielallee 1, 12345 Musterstadt`, 6);
  c.at(40);
  c.text(500, 'Seite 1 von 1', 6);

  return renderFixture(c);
}
