import type { Line } from '@mosaix/anonymize/types';
import { failer, ibanIn, textOf, type Fail } from '../../statements/parsers/text.ts';
import type { BrokerDocument, DocumentParser, TradeDoc, TransferDoc, TransferPosition } from '../types.ts';
import { cell, pagesComplete, rowsOf, type Row, type Span } from './rows.ts';
import { assertPrice, dayOf, decimalOf, digitsOf, type Style } from './values.ts';

// Trade Republic: Wertpapierabrechnung (neues und altes Layout) und Depotübertrag.
// Von Abrechnungen wird nur die erste Seite gelesen; Steuerdetails auf den folgenden Seiten bleiben unberücksichtigt.

const HEADER = 'TRADE REPUBLIC BANK';
const TITLE = /^(?:WERTPAPIERABRECHNUNG(?: (SPARPLAN|ROUND UP|SAVEBACK))?|DIVIDENDE)$/;
const DIVIDEND_TITLE = 'DIVIDENDE';
const TRANSFER = /^DEPOTÜBERTRAG\b/;
const TRANSFER_IN = 'DEPOTÜBERTRAG EINGEHEND';
// Beschriftungen im Kopf; ihre Lage unterscheidet das alte vom neuen Layout.
const LABEL_WORDS = new Set(['DATUM', 'AUSFÜHRUNG', 'DEPOT']);
const LABELS: Record<string, TradeDoc['label']> = { SPARPLAN: 'savings_plan', 'ROUND UP': 'round_up', SAVEBACK: 'saveback' };
// Betrag mit Währung; "1.145 USD/EUR" ist kein Betrag, weil nach der Währung ein "/" steht.
const MONEY = /([+\-−]?\d[\d.,]*)\s*(EUR|USD|€)(?![/\w])/g;
const DATE_IN = /\d{4}-\d{2}-\d{2}|\d{2}\.\d{2}\.\d{4}/;
const DAY_DE = /\d{2}\.\d{2}\.\d{4}/;
const ISIN_LINE = /^(?:ISIN:\s*)?([A-Z]{2}[A-Z0-9]{9}\d)$/;
// Zeilen, die Zwischensummen und Kurse nennen; sie stehen am Zeilenanfang.
const SUBTOTAL = /^(Zwischensumme|Bruttobetrag|Kurs)\b/;
// Steuerzeilen der ABRECHNUNG (ohne Groß- und Kleinschreibung); alle anderen Abzüge sind Gebühren.
const TAX = /steuer|solidarit/i;

// Beschriftungen im Kopf stehen rechts der Anschrift: im alten Layout bei 329, im neuen bei 399.
const LABEL_X = 300;
const NEW_LABEL_X = 360;
// Stückzahl mit Einheit, z. B. "2 Stk.", "4.5 Stücke"; die Einheit wird nicht geprüft.
const QUANTITY = /^(\d[\d.,]*) \p{L}+\.?$/u;

// Spalten der Tabelle und der Buchung (IBAN links); account endet vor der Wertstellung.
interface Layout { name: Span; quantity: Span; price: Span; account: Span }
// Neues Layout: Name 48, Anzahl 248, Preis 348 oder Ertrag 323.
const NEW: Layout = { name: [0, 235], quantity: [235, 310], price: [310, 450], account: [0, 310] };
// Altes Layout: Name 74, Anzahl 218, Kurs 291.
const OLD: Layout = { name: [0, 210], quantity: [210, 285], price: [285, 380], account: [0, 285] };
// Depotübertrag: Nummer 74, Name 218, Anzahl rechtsbündig an 435.
const TRANSFER_COLUMNS = { no: [60, 105], name: [210, 380], quantity: [380, Number.POSITIVE_INFINITY] } as const;

// Betrag je Treffer; cents null, wenn die Zahl nicht lesbar ist.
interface Money { cents: number | null; eur: boolean }

// Beträge der Zeile in Cent; Vorzeichen wie gedruckt.
function moneyIn(text: string, style: Style): Money[] {
  return [...text.matchAll(MONEY)].map((m) => ({
    cents: decimalOf(m[1]!, 2, style),
    eur: m[2] !== 'USD',
  }));
}

// Einzelner Euro-Betrag der Zeile; null ohne Euro-Betrag.
function eurOf(row: Row, style: Style): Money | null {
  return moneyIn(row.text, style).find((m) => m.eur) ?? null;
}

// Kopfzeile mit Beschriftung rechts der Anschrift und ihrem Wert in derselben Zeile; null ohne Beschriftung oder Wert.
export function labelled(rows: Row[], label: string): { value: string; row: Row } | null {
  for (const row of rows) {
    const at = row.items.find((it) => it.x >= LABEL_X && it.str.trim() === label);
    if (at === undefined) continue;
    const value = textOf(row.items.filter((it) => it.x > at.x));
    return value === '' ? null : { value, row };
  }
  return null;
}

// Kopfzeile der Bank; dahinter folgen Rechtsform und Anschrift in derselben Zeile.
export function hasHeader(lines: Line[]): boolean {
  return lines.some((l) => l.page === 1 && textOf(l.items).startsWith(HEADER));
}

// Wertpapierabrechnung: Übersicht, Tabelle, optional ABRECHNUNG, BUCHUNG.
function parseTrade(rows: Row[], titleRow: Row, fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  const suffix = TITLE.exec(titleRow.text)?.[1];
  const dividend = titleRow.text === DIVIDEND_TITLE;
  // Das alte Layout erkennt man an den Beschriftungen oben, die dort weiter links stehen.
  const old = rows.some((r) => r.items.some((it) => LABEL_WORDS.has(it.str.trim()) && it.x >= LABEL_X && it.x < NEW_LABEL_X));
  const layout = old ? OLD : NEW;
  const style: Style = dividend && !old ? 'point' : 'comma';
  const label: TradeDoc['label'] = dividend ? 'dividend' : suffix !== undefined ? LABELS[suffix]! : 'order';

  // Übersicht: der Satz nach der Überschrift nennt die Art und den Ausführungstag.
  const overviewIdx = rows.findIndex((r) => r.text === 'ÜBERSICHT');
  const overview = rows[overviewIdx + 1];
  if (overviewIdx === -1 || overview === undefined) return fail('truncated', null);

  let kind: TradeDoc['kind'];
  let date: string | null = null;
  if (dividend) {
    kind = 'dividend';
  } else {
    if (/\b(Verkauf|SELL)\b/.test(overview.text)) kind = 'sell';
    else if (/\b(Kauf\b|Sparplan|Round up\b|Saveback\b)/.test(overview.text)) kind = 'buy';
    else return fail('unsupported', null);
    const day = DAY_DE.exec(overview.text)?.[0];
    date = day === undefined ? null : dayOf(day);
    if (date === null) return fail('unreadable_line', overview.index);
  }

  // Beschriftungen rechts: Ausführung (Referenz), Depot.
  const ref = labelled(rows, 'AUSFÜHRUNG')?.value ?? null;
  const depotNumber = labelled(rows, 'DEPOT')?.value ?? null;

  // Tabelle: Kopf, Name, Stück und Preis, optional ISIN, dann GESAMT. Bei Dividenden im neuen Layout stehen
  // Stück und Ertrag eine Zeile unter dem Namen.
  const headIdx = rows.findIndex((r) => r.text.startsWith('POSITION'));
  if (headIdx === -1) return fail('truncated', null);
  const totalIdx = rows.findIndex((r, k) => k > headIdx && r.text.startsWith('GESAMT'));
  if (totalIdx === -1) return fail('truncated', null);
  const table = rows.slice(headIdx + 1, totalIdx);
  const securityRow = table.find((r) => /\d/.test(cell(r, layout.quantity)));
  if (securityRow === undefined) return fail('unreadable_line', rows[headIdx]!.index);

  const nameRow = table.find((r) => cell(r, layout.name) !== '' && !ISIN_LINE.test(r.text));
  if (nameRow === undefined || nameRow.index > securityRow.index) return fail('unreadable_line', securityRow.index);
  const name = cell(nameRow, layout.name);
  const quantityText = QUANTITY.exec(cell(securityRow, layout.quantity))?.[1] ?? '';
  const priceText = cell(securityRow, layout.price);
  const quantity = decimalOf(quantityText, 8, style);
  if (quantity === null) return fail('unreadable_line', securityRow.index);
  const isinRow = table.find((r) => ISIN_LINE.test(r.text));
  const isin = isinRow === undefined ? null : ISIN_LINE.exec(isinRow.text)![1]!;
  const priceMicro = dividend ? null : decimalOf(priceText, 6, style);
  if (!dividend && priceMicro === null) return fail('unreadable_line', securityRow.index);

  const tableTotal = eurOf(rows[totalIdx]!, style);
  if (tableTotal !== null && tableTotal.cents === null) return fail('unreadable_line', rows[totalIdx]!.index);

  // Basis in EUR: bei Dividenden die letzte Zwischensumme in EUR, sonst der Tabellen-GESAMT.
  // Alle EUR-Zeilen nach dieser Zeile werden addiert; davor steckt der Betrag schon in der Zwischensumme.
  let base: { cents: number | null; index: number } | null = null;
  if (dividend) {
    const eurSubtotal = [...rows].reverse().find((r) => SUBTOTAL.test(r.text) && r.text.includes('EUR') && eurOf(r, style) !== null);
    if (eurSubtotal !== undefined) base = { cents: eurOf(eurSubtotal, style)!.cents, index: eurSubtotal.index };
  } else if (tableTotal !== null) {
    base = { cents: tableTotal.cents, index: rows[totalIdx]!.index };
  }
  if (base === null) return fail('truncated', null);
  if (base.cents === null) return fail('unreadable_line', base.index);
  const baseCents: number = base.cents;
  const baseIndex = base.index;

  // ABRECHNUNG (kann fehlen): Abzüge in EUR bis GESAMT. Steuern und Gebühren werden getrennt gezählt.
  const feeHeadIdx = rows.findIndex((r) => r.text === 'ABRECHNUNG');
  let feeCents = 0;
  let taxCents = 0;
  let feeTotal: Money | null = null;
  let feeTotalIdx = -1;
  if (feeHeadIdx !== -1) {
    feeTotalIdx = rows.findIndex((r, k) => k > feeHeadIdx && r.text.startsWith('GESAMT'));
    if (feeTotalIdx === -1) return fail('truncated', null);
    for (const row of rows.slice(feeHeadIdx + 1, feeTotalIdx)) {
      if (SUBTOTAL.test(row.text)) continue;
      if (dividend && row.index <= baseIndex) continue;
      for (const m of moneyIn(row.text, style)) {
        if (!m.eur) continue;
        if (m.cents === null) return fail('unreadable_line', row.index);
        if (TAX.test(row.text)) taxCents += m.cents;
        else feeCents += m.cents;
      }
    }
    feeTotal = eurOf(rows[feeTotalIdx]!, style);
    if (feeTotal === null) return fail('truncated', null);
    if (feeTotal.cents === null) return fail('unreadable_line', rows[feeTotalIdx]!.index);
  }

  // Buchung: Spaltenkopf, darunter IBAN, Wertstellung und Betrag in einer Zeile.
  const bookingIdx = rows.findIndex((r) => r.text === 'BUCHUNG');
  if (bookingIdx === -1) return fail('truncated', null);
  const valueRow = rows[rows.findIndex((r, k) => k > bookingIdx && r.text.startsWith('VERRECHNUNGSKONTO')) + 1];
  if (valueRow === undefined || valueRow.index <= rows[bookingIdx]!.index) return fail('truncated', null);
  const valueDay = DATE_IN.exec(valueRow.text)?.[0];
  const valueDate = valueDay === undefined ? null : dayOf(valueDay);
  if (valueDate === null) return fail('unreadable_line', valueRow.index);
  const booked = eurOf(valueRow, style);
  if (booked === null) return fail('unreadable_line', valueRow.index);
  if (booked.cents === null) return fail('unreadable_line', valueRow.index);
  // Nur die Spalte der IBAN; die Ziffern der Wertstellung würden sonst angehängt.
  const iban = ibanIn({ ...valueRow, text: cell(valueRow, layout.account) });

  // Buchungstag: bei Dividenden Datum und Wertstellung zugleich.
  if (dividend) date = valueDate;

  // Vorzeichen: Käufe mindern das Konto, Verkäufe und Dividenden erhöhen es.
  const signedBase = kind === 'buy' ? -baseCents : baseCents;
  const expected = signedBase + feeCents + taxCents;

  if (options?.sums !== false) {
    if (expected !== booked.cents) return fail('document_mismatch', valueRow.index);
    if (feeTotal !== null && feeTotal.cents !== expected) return fail('document_mismatch', rows[feeTotalIdx]!.index);
    if (!dividend && priceMicro !== null) {
      const ok = assertPrice({
        quantity,
        quantityDigits: digitsOf(quantityText, style),
        priceMicro,
        priceDigits: digitsOf(priceText, style),
        cents: baseCents,
      });
      if (!ok) return fail('document_mismatch', securityRow.index);
    }
  }

  const doc: TradeDoc = {
    form: 'trade',
    depot: { broker: 'trade_republic', number: depotNumber },
    ref,
    iban,
    security: { name, isin, symbol: null },
    kind,
    label,
    date: date!,
    valueDate,
    quantity,
    priceMicro,
    amountCents: Math.abs(booked.cents),
    feeCents: Math.abs(feeCents),
  };
  return doc;
}

// Depotübertrag eingehend: Tabelle mit Nummer, Buchung, Name und Anzahl je Position; Namenszusatz und ISIN darunter.
// Eine Summe ist nicht gedruckt, deshalb müssen alle Seiten vorliegen und jede Position ihre ISIN haben.
function parseTransfer(rows: Row[], fail: Fail): BrokerDocument {
  if (!pagesComplete(rows)) return fail('truncated', null);
  const headIdx = rows.findIndex((r) => r.text.startsWith('NR.'));
  if (headIdx === -1) return fail('truncated', null);

  // Das Datum im Kopf ist der Tag des Übertrags.
  const depotNumber = labelled(rows, 'DEPOT')?.value ?? null;
  const ref = labelled(rows, 'AUSFÜHRUNG')?.value ?? null;
  const dateLabel = labelled(rows, 'DATUM');
  if (dateLabel === null) return fail('truncated', null);
  const date = dayOf(dateLabel.value);
  if (date === null) return fail('unreadable_line', dateLabel.row.index);

  // Eine Position beginnt mit ihrer Nummer und hat rechts eine Anzahl; eines ohne das andere ist nicht lesbar.
  const found: { name: string; isin: string | null; quantity: number }[] = [];
  for (const row of rows.slice(headIdx + 1)) {
    const numbered = /^\d+$/.test(cell(row, TRANSFER_COLUMNS.no));
    const quantityText = cell(row, TRANSFER_COLUMNS.quantity);
    if (numbered || /\bStk\b/.test(quantityText)) {
      const quantity = numbered ? decimalOf(quantityText, 8, 'comma') : null;
      const name = cell(row, TRANSFER_COLUMNS.name);
      if (quantity === null || quantity <= 0 || name === '') return fail('unreadable_line', row.index);
      found.push({ name, isin: null, quantity });
      continue;
    }
    const last = found.at(-1);
    if (last !== undefined && last.isin === null) last.isin = ISIN_LINE.exec(cell(row, TRANSFER_COLUMNS.name))?.[1] ?? null;
  }
  if (found.length === 0 || found.some((p) => p.isin === null)) return fail('truncated', null);

  const positions: TransferPosition[] = found.map((p) => ({
    security: { name: p.name, isin: p.isin, symbol: null },
    quantity: p.quantity,
    date,
    valueDate: date,
  }));
  const doc: TransferDoc = {
    form: 'transfer',
    depot: { broker: 'trade_republic', number: depotNumber },
    ref,
    direction: 'in',
    positions,
  };
  return doc;
}

export const tradeRepublic: DocumentParser = {
  id: 'trade_republic',

  detect(lines: Line[]): boolean {
    return hasHeader(lines) && lines.some((l) => {
      const text = textOf(l.items);
      return l.page === 1 && (TITLE.test(text) || TRANSFER.test(text));
    });
  },

  parse(lines: Line[], options?: { sums?: boolean }): BrokerDocument {
    const fail: Fail = failer(lines);
    const all = rowsOf(lines);
    const rows = all.filter((r) => r.page === 1);

    const titleRow = rows.find((r) => TITLE.test(r.text) || TRANSFER.test(r.text));
    if (titleRow === undefined) return fail('unsupported', null);
    if (TRANSFER.test(titleRow.text)) {
      // Nur der eingehende Übertrag wird gelesen; jeder andere Zusatz ist nicht unterstützt.
      if (titleRow.text !== TRANSFER_IN) return fail('unsupported', null);
      return parseTransfer(all, fail);
    }
    return parseTrade(rows, titleRow, fail, options);
  },
};
