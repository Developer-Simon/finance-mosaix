import type { Line } from '@mosaix/anonymize/types';
import { failer, ibanIn, textOf, type Fail } from '../../statements/parsers/text.ts';
import { unitPrice } from '../../portfolio/calc.ts';
import type { BrokerDocument, DocumentParser, HoldingPosition, HoldingsDoc, TradeDoc, TransferDoc, TransferPosition } from '../types.ts';
import { cell, pagesComplete, rowsOf, type Row } from './rows.ts';
import { assertPrice, dayOf, decimalOf, digitsOf } from './values.ts';

// Scalable Capital Bank: Wertpapierabrechnung (Kauf, Verkauf, Sparplan), Dividende und eingehender Depotübertrag.
// Von Abrechnungen wird nur die erste Seite gelesen; Steuerdetails auf den folgenden Seiten bleiben unberücksichtigt.

const HEADER = 'Scalable Capital Bank';
const TRADE_TITLE = 'Wertpapierabrechnung';
const DIVIDEND_TITLE = 'Dividende';
const TRANSFER_IN = /^in Depot (\d+)$/;
// Depotauszug: Stichtag und Depotnummer in einer Zeile; Gesamtwert auf Seite 1, danach eine Tabelle je Gruppe.
const HOLDINGS_TITLE = 'Depotauszug';
const HOLDINGS_DATE = /^per (\d{2}\.\d{2}\.\d{4}) • Depot (\d+)$/;
// Betrag mit Komma; Zeilen mit Betrag ohne Stückzahl sind Positionen, die nicht lesbar sind.
const AMOUNT_LIKE = /\d,\d{2}/;
// Depot in einer Zeile am Ende; ohne „in“ davor ist es ein Ausgang, der nicht gelesen wird.
const DEPOT_LINE = /(?:^|\s)Depot (\d+)$/;
const DAY_DE = /\d{2}\.\d{2}\.\d{4}/;
const ISIN_ONLY = /^([A-Z]{2}[A-Z0-9]{9}\d)$/;
// Steuerzeilen der Abrechnung; alle anderen Abzüge vor dem Abschluss sind Gebühren.
const TAX = /steuer/i;

// Zeile der Abrechnung: Typ, Name, Stückzahl, Kurs und Betrag. Die Zahlen sind rechtsbündig, ihre Lage hängt von
// der Länge ab, deshalb zählt die Reihenfolge.
const TRADE_LINE = /^(Kauf|Verkauf) (.+) (\S+) Stk\. (\S+) EUR (\S+) EUR$/;
// Zeile der Dividende: Buchung, Wertstellung, Typ, Betrag je Stück, Anzahl und Gesamtbetrag.
const DIVIDEND_LINE = /^(\d{2}\.\d{2}\.\d{4}) (\d{2}\.\d{2}\.\d{4}) .+ (\S+) EUR (\S+) (\S+) EUR$/;
// Zeile unter der Tabelle: Beschriftung und Betrag.
const AMOUNT_LINE = /^(.+) (\S+) EUR$/;

// Spalten in x-Punkten; die Spalte reicht von (einschließlich) bis (ausschließlich).
// Eingang: Stückzahl 72, Name 127, Verwahrung 279, Buchung 412, Wertstellung 484.
const TRANSFER = {
  quantity: [60, 120] as const,
  name: [120, 270] as const,
  booked: [400, 465] as const,
  value: [465, Number.POSITIVE_INFINITY] as const,
};
// Kopf des Dividendenbelegs: Beschriftung links bis 165, Wert bei 171.
const HEAD_LABEL = [0, 165] as const;
const HEAD_VALUE = [165, Number.POSITIVE_INFINITY] as const;
// Depotauszug: Stückzahl mit Dezimalpunkt bei 72, Name bei 120, Verwahrung ab 384, Wert rechtsbündig an 523.
const HOLDINGS = {
  quantity: [60, 115] as const,
  name: [115, 380] as const,
  value: [455, Number.POSITIVE_INFINITY] as const,
};
// Stückzahl mit Dezimalpunkt; Sätze und Fußzeilen in derselben Spalte sind keine reine Zahl.
const POINT_NUMBER = /^\d[\d.,]*$/;

// Betrag einer Spalte in Cent; null, wenn die Zahl nicht lesbar ist.
function centsOf(text: string): number | null {
  return decimalOf(text, 2, 'comma');
}

// Zeilen mit Betrag direkt unter der Tabelle: Gebühren und Steuern, zuletzt der Abschluss. Die erste Zeile ohne
// Betrag beendet den Block; Beträge weiter unten gehören zu anderen Tabellen. isClosing prüft die letzte Zeile.
function closing(
  rows: Row[], fail: Fail, isClosing: (label: string, cents: number) => boolean,
): { fees: number; taxes: number; booked: number; row: Row } {
  const amounts: { label: string; cents: number; row: Row }[] = [];
  for (const row of rows) {
    if (!row.text.endsWith(' EUR')) break;
    const m = AMOUNT_LINE.exec(row.text);
    const cents = m === null ? null : centsOf(m[2]!);
    if (cents === null) return fail('unreadable_line', row.index);
    amounts.push({ label: m![1]!, cents, row });
  }
  const last = amounts.pop();
  if (last === undefined || !isClosing(last.label, last.cents)) return fail('truncated', null);
  let fees = 0;
  let taxes = 0;
  for (const { label, cents } of amounts) {
    if (TAX.test(label)) taxes += cents;
    else fees += cents;
  }
  return { fees, taxes, booked: last.cents, row: last.row };
}

// Wertpapierabrechnung: Untertitel, Ausführung mit Referenz, Depot, Tabelle, Gebühren, Abschluss, Verrechnungskonto.
function parseTrade(rows: Row[], titleIdx: number, fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  const subtitle = rows[titleIdx + 1]?.text ?? '';
  const label: TradeDoc['label'] = subtitle.startsWith('Sparplan') ? 'savings_plan' : 'order';

  // Referenz ist das letzte Element der Zeile.
  const execRow = rows.find((r) => r.text.startsWith('Ausführung '));
  if (execRow === undefined) return fail('truncated', null);
  const day = DAY_DE.exec(execRow.text)?.[0];
  const date = day === undefined ? null : dayOf(day);
  if (date === null) return fail('unreadable_line', execRow.index);
  const ref = execRow.text.split(' ').pop() ?? null;

  // Hinter der Depotnummer folgt in derselben Zeile die Verwahrung.
  const depotNumber = rows.map((r) => /^Depot (\d+)(?: |$)/.exec(r.text)?.[1]).find((x) => x !== undefined) ?? null;

  // Tabelle: Kopf, eine Zeile mit Typ Kauf oder Verkauf, optional ISIN darunter.
  const headIdx = rows.findIndex((r) => r.text.startsWith('Typ ') && r.text.includes('Anzahl'));
  if (headIdx === -1) return fail('truncated', null);
  const tradeIdx = rows.findIndex((r, k) => k > headIdx && /^(Kauf|Verkauf)\b/.test(r.text));
  if (tradeIdx === -1) return fail('truncated', null);
  const tradeRow = rows[tradeIdx]!;
  const m = TRADE_LINE.exec(tradeRow.text);
  if (m === null) return fail('unreadable_line', tradeRow.index);
  const kind: TradeDoc['kind'] = m[1] === 'Verkauf' ? 'sell' : 'buy';
  const name = m[2]!;
  const quantityText = m[3]!;
  const priceText = m[4]!;
  const quantity = decimalOf(quantityText, 8, 'comma');
  const priceMicro = decimalOf(priceText, 6, 'comma');
  const base = centsOf(m[5]!);
  if (quantity === null || priceMicro === null || base === null) return fail('unreadable_line', tradeRow.index);

  const isinIdx = rows.findIndex((r, k) => k > tradeIdx && ISIN_ONLY.test(r.text));
  const isin = isinIdx === -1 ? null : rows[isinIdx]!.text;

  // Abschluss: Belastung beim Kauf, Gutschrift beim Verkauf; davor Gebühren und Steuern.
  const word = kind === 'buy' ? 'Belastung' : 'Gutschrift';
  const end = closing(rows.slice((isinIdx === -1 ? tradeIdx : isinIdx) + 1), fail, (label) => label === word);

  // Verrechnungskonto mit Valuta; der Satz steht nach dem Abschluss.
  const bankRow = rows.find((r, k) => k > tradeIdx && r.text.includes('Verrechnungskonto'));
  if (bankRow === undefined) return fail('truncated', null);
  const iban = ibanIn(bankRow);
  if (iban === null) return fail('unreadable_line', bankRow.index);
  const valueDay = /\(Valuta:\s*(\d{2}\.\d{2}\.\d{4})\)/.exec(bankRow.text)?.[1];
  const valueDate = valueDay === undefined ? null : dayOf(valueDay);
  if (valueDate === null) return fail('unreadable_line', bankRow.index);

  // Summenprüfung: Der Abschluss ist ohne Vorzeichen gedruckt. Abzüge mindern die Gutschrift und erhöhen die Belastung.
  const expected = kind === 'buy' ? base + Math.abs(end.fees + end.taxes) : base + end.fees + end.taxes;
  if (options?.sums !== false) {
    if (expected !== end.booked) return fail('document_mismatch', end.row.index);
    const ok = assertPrice({
      quantity,
      quantityDigits: digitsOf(quantityText, 'comma'),
      priceMicro,
      priceDigits: digitsOf(priceText, 'comma'),
      cents: base,
    });
    if (!ok) return fail('document_mismatch', tradeRow.index);
  }

  const doc: TradeDoc = {
    form: 'trade',
    depot: { broker: 'scalable', number: depotNumber },
    ref,
    iban,
    security: { name, isin, symbol: null },
    kind,
    label,
    date: date!,
    valueDate,
    quantity,
    priceMicro,
    amountCents: Math.abs(end.booked),
    feeCents: Math.abs(end.fees),
  };
  return doc;
}

// Dividende: Kopf mit Wertpapier, ISIN und Verrechnungskonto, Tabelle mit Buchung und Wertstellung, Steuern, Nettobetrag.
function parseDividend(rows: Row[], titleIdx: number, fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  // Kopf: Beschriftung links, Wert ab x 171. Vor "Wertpapier" steht ein weiteres Wort.
  const nameRow = rows.find((r) => /\bWertpapier$/.test(cell(r, HEAD_LABEL)) && cell(r, HEAD_VALUE) !== '');
  const isinRow = rows.find((r) => cell(r, HEAD_LABEL) === 'ISIN');
  const ibanRow = rows.find((r) => cell(r, HEAD_LABEL) === 'Verrechnungskonto');
  if (nameRow === undefined || isinRow === undefined || ibanRow === undefined) return fail('truncated', null);
  const name = cell(nameRow, HEAD_VALUE);
  const isinText = cell(isinRow, HEAD_VALUE);
  const isin = ISIN_ONLY.exec(isinText)?.[1] ?? null;
  if (isin === null) return fail('unreadable_line', isinRow.index);
  const iban = ibanIn(ibanRow);
  if (iban === null) return fail('unreadable_line', ibanRow.index);

  // Tabelle: Kopf, dann die Zeile mit dem Buchungstag.
  const headIdx = rows.findIndex((r, k) => k > titleIdx && r.text.startsWith('Buchung') && r.text.includes('Gesamt'));
  if (headIdx === -1) return fail('truncated', null);
  const pos = rows[headIdx + 1];
  if (pos === undefined) return fail('truncated', null);
  const m = DIVIDEND_LINE.exec(pos.text);
  if (m === null) return fail('unreadable_line', pos.index);

  const date = dayOf(m[1]!);
  const valueDate = dayOf(m[2]!);
  const perShareText = m[3]!;
  const quantityText = m[4]!;
  const quantity = decimalOf(quantityText, 8, 'comma');
  const perShare = decimalOf(perShareText, 6, 'comma');
  const gross = centsOf(m[5]!);
  if (date === null || valueDate === null || quantity === null || perShare === null || gross === null) return fail('unreadable_line', pos.index);

  // Abschluss: Nettobetrag als letzte Zeile, nie eine Steuer und nie negativ; davor Steuern und Gebühren.
  const end = closing(rows.slice(headIdx + 2), fail, (label, cents) => !TAX.test(label) && cents >= 0);

  const expected = gross + end.fees + end.taxes;
  if (options?.sums !== false) {
    if (expected !== end.booked) return fail('document_mismatch', end.row.index);
    const ok = assertPrice({
      quantity,
      quantityDigits: digitsOf(quantityText, 'comma'),
      priceMicro: perShare,
      priceDigits: digitsOf(perShareText, 'comma'),
      cents: gross,
    });
    if (!ok) return fail('document_mismatch', pos.index);
  }

  const doc: TradeDoc = {
    form: 'trade',
    depot: { broker: 'scalable', number: null },
    ref: null,
    iban,
    security: { name, isin, symbol: null },
    kind: 'dividend',
    label: 'dividend',
    date,
    valueDate,
    quantity,
    priceMicro: null,
    amountCents: Math.abs(end.booked),
    feeCents: Math.abs(end.fees),
  };
  return doc;
}

// Eingehender Depotübertrag: Stück, Name und ISIN je Position; Buchung und Wertstellung rechts. Eine Summe ist nicht
// gedruckt, deshalb müssen alle Seiten vorliegen.
function parseTransfer(rows: Row[], titleIdx: number, fail: Fail): BrokerDocument {
  if (!pagesComplete(rows)) return fail('truncated', null);
  const number = TRANSFER_IN.exec(rows[titleIdx]!.text)![1]!;
  const headIdx = rows.findIndex((r, k) => k > titleIdx && r.text.includes('Stückzahl') && r.text.includes('Wertstellung'));
  if (headIdx === -1) return fail('truncated', null);

  const found: { name: string; isin: string | null; quantity: number; date: string; valueDate: string }[] = [];
  for (const row of rows.slice(headIdx + 1)) {
    const quantityText = cell(row, TRANSFER.quantity);
    // Position: Stückzahl links oder Buchungstag rechts. Sätze und Fußzeilen haben beides nicht.
    if (!POINT_NUMBER.test(quantityText) && !DAY_DE.test(cell(row, TRANSFER.booked))) {
      // Zeile ohne Stückzahl: ISIN unter dem Namen der letzten Position.
      const last = found.at(-1);
      if (last !== undefined && last.isin === null) last.isin = ISIN_ONLY.exec(cell(row, TRANSFER.name))?.[1] ?? null;
      continue;
    }
    const quantity = /^\d[\d.]*$/.test(quantityText) ? decimalOf(quantityText, 8, 'point') : null;
    if (quantity === null || quantity <= 0) return fail('unreadable_line', row.index);
    const date = dayOf(cell(row, TRANSFER.booked));
    if (date === null) return fail('unreadable_line', row.index);
    const valueDate = dayOf(cell(row, TRANSFER.value));
    if (valueDate === null) return fail('unreadable_line', row.index);
    found.push({ name: cell(row, TRANSFER.name), isin: null, quantity, date, valueDate });
  }
  if (found.length === 0) return fail('truncated', null);

  const positions: TransferPosition[] = found.map((p) => ({
    security: { name: p.name, isin: p.isin, symbol: null },
    quantity: p.quantity,
    date: p.date,
    valueDate: p.valueDate,
  }));
  const doc: TransferDoc = {
    form: 'transfer',
    depot: { broker: 'scalable', number },
    ref: null,
    direction: 'in',
    positions,
  };
  return doc;
}

// Depotauszug: Seite 1 nennt den Anteil jeder Gruppe und das Gesamt. Danach folgt je Gruppe eine Tabelle mit Stückzahl,
// Name, Wert und ISIN darunter, am Ende "Gesamt" mit dem Gruppenwert. Alle Seiten werden gelesen.
// Der Kurs ergibt sich aus Wert und Stückzahl, weil er nicht gedruckt ist.
function parseHoldings(rows: Row[], fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  const sums = options?.sums !== false;
  if (!pagesComplete(rows)) return fail('truncated', null);
  const headIdx = rows.findIndex((r) => HOLDINGS_DATE.test(r.text));
  if (headIdx === -1) return fail('truncated', null);
  const head = rows[headIdx]!;
  const headMatch = HOLDINGS_DATE.exec(head.text)!;
  const date = dayOf(headMatch[1]!);
  if (date === null) return fail('unreadable_line', head.index);
  const number = headMatch[2]!;

  const positions: HoldingPosition[] = [];
  // Gesamt der Übersicht vor der ersten Tabelle; group ist die Summe der offenen Tabelle, null außerhalb.
  let total: { cents: number; row: Row } | null = null;
  let group: number | null = null;
  let tables = 0;
  for (let k = headIdx + 1; k < rows.length; k++) {
    const row = rows[k]!;
    if (row.text.startsWith('Stückzahl')) {
      group ??= 0;
      tables += 1;
      continue;
    }
    const valueText = cell(row, HOLDINGS.value);
    // Nur das Wort selbst: die Überschrift „Gesamtübersicht“ ist keine Summenzeile.
    if (/^Gesamt( |$)/.test(row.text)) {
      const cents = centsOf(valueText);
      if (cents === null) return fail('unreadable_line', row.index);
      if (group !== null) {
        if (sums && cents !== group) return fail('document_mismatch', row.index);
        group = null;
      } else if (tables === 0 && total === null) {
        total = { cents, row };
      } else {
        return fail('unreadable_line', row.index);
      }
      continue;
    }
    const quantityText = cell(row, HOLDINGS.quantity);
    if (!POINT_NUMBER.test(quantityText)) {
      // Die Übersicht nennt Beträge ohne Stückzahl; danach ist ein solcher Betrag eine unlesbare Position.
      if (tables > 0 && AMOUNT_LIKE.test(valueText)) return fail('unreadable_line', row.index);
      continue;
    }

    const quantity = decimalOf(quantityText, 8, 'point');
    const value = centsOf(valueText);
    if (group === null || quantity === null || quantity <= 0 || value === null) return fail('unreadable_line', row.index);
    // ISIN in der Folgezeile; ohne ISIN ist das Wertpapier nicht lesbar.
    const isinRow = rows[k + 1];
    const isin = isinRow === undefined ? null : ISIN_ONLY.exec(cell(isinRow, HOLDINGS.name))?.[1] ?? null;
    if (isin === null) return fail('unreadable_line', row.index);

    positions.push({
      security: { name: cell(row, HOLDINGS.name), isin, symbol: null },
      quantity,
      digits: digitsOf(quantityText, 'point'),
      priceMicro: unitPrice(value, quantity),
      priceDate: date,
      valueCents: value,
      costCents: null,
    });
    group += value;
    k += 1;
  }

  // Offene Tabelle, fehlende Übersicht oder keine Position: der Beleg ist abgeschnitten.
  if (total === null || group !== null || positions.length === 0) return fail('truncated', null);
  if (sums && positions.reduce((acc, p) => acc + p.valueCents, 0) !== total.cents) return fail('document_mismatch', total.row.index);

  const doc: HoldingsDoc = {
    form: 'holdings',
    depot: { broker: 'scalable', number },
    date,
    scope: 'isin',
    positions,
    omitted: [],
  };
  return doc;
}

export const scalable: DocumentParser = {
  id: 'scalable',

  // Beleg, wenn die erste Seite mit der Bank beginnt und ein Belegtitel oder eine Depotzeile vorkommt.
  detect(lines: Line[]): boolean {
    const page1 = lines.filter((l) => l.page === 1).map((l) => textOf(l.items));
    if (!page1[0]?.startsWith(HEADER)) return false;
    if (page1.some((t) => t === TRADE_TITLE || t === DIVIDEND_TITLE || t === HOLDINGS_TITLE || TRANSFER_IN.test(t))) return true;
    // Eine Depotzeile am Ende zählt nur mit dem Tabellenkopf des Depotübertrags (Ausgang).
    const depotHead = page1.some((t) => t.includes('Stückzahl') && t.includes('Wertpapier'));
    return depotHead && page1.some((t) => DEPOT_LINE.test(t));
  },

  parse(lines: Line[], options?: { sums?: boolean }): BrokerDocument {
    const fail: Fail = failer(lines);
    const all = rowsOf(lines);
    const rows = all.filter((r) => r.page === 1);
    if (rows.some((r) => r.text === HOLDINGS_TITLE)) return parseHoldings(all, fail, options);

    const titleIdx = rows.findIndex((r) => r.text === TRADE_TITLE || r.text === DIVIDEND_TITLE || TRANSFER_IN.test(r.text));
    // Ohne Belegtitel ist es ein Ausgang oder ein anderer, nicht gelesener Beleg.
    if (titleIdx === -1) return fail('unsupported', null);
    const title = rows[titleIdx]!.text;
    if (TRANSFER_IN.test(title)) return parseTransfer(all, all.indexOf(rows[titleIdx]!), fail);
    if (title === DIVIDEND_TITLE) return parseDividend(rows, titleIdx, fail, options);
    return parseTrade(rows, titleIdx, fail, options);
  },
};
