import type { Line } from '@mosaix/anonymize/types';
import { failer, textOf, type Fail } from '../../statements/parsers/text.ts';
import type { BrokerDocument, DocumentParser, ExchangeDoc, SecurityRef, TradeDoc, TransferDoc, TransferPosition } from '../types.ts';
import { cell, pagesComplete, rowsOf, type Row, type Span } from './rows.ts';
import { assertPrice, dayOf, decimalOf, digitsOf } from './values.ts';

// Baader Bank (Broker scalable): Wertpapierabrechnung Kauf (auch als Storno), Fusion und Depotausgang.
// Die Belege nennen die Bank in Kopf oder Fuß; Depotausgänge stehen über mehrere Seiten. Das Verrechnungskonto ist
// nur als Kontonummer gedruckt, deshalb bleibt die IBAN leer.

const HEADER = 'Baader Bank';
const TRADE_PREFIX = 'Wertpapierabrechnung:';
const FUSION = /^Fusion\b/;
// Formularcode des Depotausgangs rechts im Fuß, z. B. "AUSLIEFERUNG-000.001".
const FOOTER = 'AUSLIEFERUNG';
const DAY_DE = /\d{2}\.\d{2}\.\d{4}/;
const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
// Betrag am Zeilenende, optional mit Minus nach dem Betrag (Steuerzeile „EUR 40,00 -“).
const EUR_AMOUNT = /EUR\s+(\d[\d.]*,\d{2})(?:\s+-)?$/;
// Steuerzeile der Fusion: Betrag mit Minus am Ende.
const TAX_LINE = /EUR\s+\d[\d.]*,\d{2}\s+-$/;
// Wertpapierzeile: Stückzahl, Name, optional Kurs in EUR am Ende.
const STK = /^STK\s+(\S+)\s+(.+?)(?:\s+EUR\s+(\d[\d.]*,\d+))?$/;
// Spalte rechts im Kopf; Depot-Nr. und Referenz-Nr. stehen ab x 415.
const RIGHT: Span = [415, Number.POSITIVE_INFINITY];

// Wertpapierblock: ISIN aus der Nominale-Zeile, Name und Stückzahl aus der STK-Zeile.
interface Block { security: SecurityRef; quantity: number; quantityText: string; priceText: string | null; row: Row }

// true, wenn die Zeile den Formularcode des Depotausgangs trägt; er steht hinter der Anschrift.
const hasFooter = (line: Line): boolean => line.items.some((it) => it.str.startsWith(FOOTER));

// Wert hinter Depot-Nr. oder Referenz-Nr. rechts im Kopf; null, wenn die Beschriftung fehlt.
// Der Wert muss nur aus Ziffern bestehen, sonst ist die Zeile unlesbar.
function headNumber(rows: Row[], label: 'Depot-Nr.:' | 'Referenz-Nr.:', fail: Fail): string | null {
  for (const row of rows) {
    const text = cell(row, RIGHT);
    const at = text.indexOf(label);
    if (at === -1) continue;
    const value = text.slice(at + label.length).trim();
    if (!/^\d+$/.test(value)) return fail('unreadable_line', row.index);
    return value;
  }
  return null;
}

// Datum am Zeilenende hinter einer Beschriftung („Handelstag:“, „Valuta:“); links davon steht die Verwahrung.
function labelDay(row: Row, label: string, fail: Fail): string {
  const m = new RegExp(`${label}\\s(\\d{2}\\.\\d{2}\\.\\d{4})$`).exec(row.text);
  const day = m === null ? null : dayOf(m[1]!);
  if (day === null) return fail('unreadable_line', row.index);
  return day;
}

// Jede Zeile eines Blocktyps (STK, Handelstag, Valuta) gehört zu genau einer Nominale-Zeile davor.
// Eine zweite Zeile zum selben Block oder eine ohne Block ist überzählig und wird abgelehnt.
function ownedBy(rows: Row[], nominals: number[], pattern: RegExp, fail: Fail): void {
  const owners = new Set<number>();
  for (const [k, row] of rows.entries()) {
    if (!pattern.test(row.text)) continue;
    const owner = nominals.filter((n) => n < k).at(-1);
    if (owner === undefined || owners.has(owner)) return fail('unreadable_line', row.index);
    owners.add(owner);
  }
}

// Betrag einer Zeile in Cent (ohne Vorzeichen); fail bei unlesbarem Betrag.
function centsIn(row: Row, fail: Fail): number {
  const m = EUR_AMOUNT.exec(row.text);
  const cents = m === null ? null : decimalOf(m[1]!, 2, 'comma');
  if (cents === null) return fail('unreadable_line', row.index);
  return cents;
}

// Datum aus der Zeile als YYYY-MM-DD; fail bei fehlendem oder ungültigem Datum.
function dayIn(text: string, row: Row, fail: Fail): string {
  const m = DAY_DE.exec(text);
  const day = m === null ? null : dayOf(m[0]);
  if (day === null) return fail('unreadable_line', row.index);
  return day;
}

// Wertpapierblock ab der Zeile „Nominale ISIN:“ (Index nominal) bis vor end.
function block(rows: Row[], nominal: number, end: number, fail: Fail): Block {
  const head = rows[nominal]!;
  const isin = /ISIN:\s*(\S+)/.exec(head.text)?.[1] ?? '';
  if (!ISIN.test(isin)) return fail('unreadable_line', head.index);
  const stk = rows.slice(nominal + 1, end).find((r) => /^STK\s/.test(r.text));
  if (stk === undefined) return fail('truncated', null);
  const m = STK.exec(stk.text);
  const quantity = m === null ? null : decimalOf(m[1]!, 8, 'comma');
  if (m === null || quantity === null) return fail('unreadable_line', stk.index);
  return {
    security: { name: m[2]!.trim(), isin, symbol: null },
    quantity,
    quantityText: m[1]!,
    priceText: m[3] ?? null,
    row: stk,
  };
}

// Kauf oder Storno: Ausführung mit Datum, Wertpapierblock mit Kurs, Kurswert, Gebühren, Belastung.
function parseBuy(rows: Row[], titleIdx: number, fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  const rest = rows[titleIdx]!.text.slice(TRADE_PREFIX.length).trim();
  const storno = /\bSTORNO$/.test(rest);
  // Hinter der Art steht ein Zusatz wie „KOPIE“; er ändert nichts.
  if (!/^Kauf\b/.test(rest)) return fail('unsupported', null);

  const ref = headNumber(rows, 'Referenz-Nr.:', fail);
  const depot = { broker: 'scalable' as const, number: headNumber(rows, 'Depot-Nr.:', fail) };

  // Ausführungstag: erstes Datum nach der Zeile, die auf „zur Ausführung:“ endet.
  const execIdx = rows.findIndex((r) => r.text.endsWith('zur Ausführung:'));
  if (execIdx === -1) return fail('truncated', null);
  const execRow = rows.slice(execIdx + 1).find((r) => DAY_DE.test(r.text));
  if (execRow === undefined) return fail('truncated', null);
  const date = dayIn(execRow.text, execRow, fail);

  const nominalIdx = rows.findIndex((r, k) => k > titleIdx && r.text.startsWith('Nominale ISIN:'));
  if (nominalIdx === -1) return fail('truncated', null);
  const kwIdx = rows.findIndex((r, k) => k > nominalIdx && r.text.startsWith('Kurswert'));
  if (kwIdx === -1) return fail('truncated', null);
  const closingIdx = rows.findIndex((r, k) => k > kwIdx && r.text.startsWith('Zu Lasten Konto'));
  if (closingIdx === -1) return fail('truncated', null);

  const blk = block(rows, nominalIdx, kwIdx, fail);
  if (blk.priceText === null) return fail('unreadable_line', blk.row.index);
  const priceMicro = decimalOf(blk.priceText, 6, 'comma');
  if (priceMicro === null) return fail('unreadable_line', blk.row.index);
  const base = centsIn(rows[kwIdx]!, fail);

  // Alle Zeilen mit Betrag zwischen Kurswert und Belastung sind Gebühren.
  let fees = 0;
  for (const row of rows.slice(kwIdx + 1, closingIdx)) {
    if (/\bEUR\b/.test(row.text)) fees += centsIn(row, fail);
  }

  const closing = rows[closingIdx]!;
  const valueDay = /Valuta:\s*(\d{2}\.\d{2}\.\d{4})/.exec(closing.text)?.[1];
  if (valueDay === undefined) return fail('unreadable_line', closing.index);
  const valueDate = dayIn(valueDay, closing, fail);
  const booked = centsIn(closing, fail);

  if (options?.sums !== false) {
    if (base + fees !== booked) return fail('document_mismatch', closing.index);
    const ok = assertPrice({
      quantity: blk.quantity,
      quantityDigits: digitsOf(blk.quantityText, 'comma'),
      priceMicro,
      priceDigits: digitsOf(blk.priceText, 'comma'),
      cents: base,
    });
    if (!ok) return fail('document_mismatch', blk.row.index);
  }

  const trade: TradeDoc = {
    form: 'trade',
    depot,
    ref,
    iban: null,
    security: blk.security,
    kind: 'buy',
    label: 'order',
    date,
    valueDate,
    quantity: blk.quantity,
    priceMicro,
    amountCents: booked,
    feeCents: fees,
  };
  if (!storno) return trade;
  return { form: 'storno', ref, trade };
}

// Fusion: Ausbuchung von einem Wertpapier, Einbuchung des anderen, Steuerzeilen und optionale Belastung.
// Nur die erste Seite; die folgenden Seiten schlüsseln die Steuer mit weiteren Beträgen auf.
function parseFusion(rows: Row[], fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  const ref = headNumber(rows, 'Referenz-Nr.:', fail);
  const depot = { broker: 'scalable' as const, number: headNumber(rows, 'Depot-Nr.:', fail) };

  const outIdx = rows.findIndex((r) => r.text.startsWith('Ausbuchung'));
  const inIdx = rows.findIndex((r) => r.text.startsWith('Einbuchung'));
  if (outIdx === -1 || inIdx === -1) return fail('truncated', null);
  const perDay = /per\s+(\d{2}\.\d{2}\.\d{4})/.exec(rows[outIdx]!.text)?.[1];
  if (perDay === undefined) return fail('truncated', null);
  const date = dayIn(perDay, rows[outIdx]!, fail);

  const outNominal = rows.findIndex((r, k) => k > outIdx && r.text.startsWith('Nominale ISIN:'));
  if (outNominal === -1 || outNominal > inIdx) return fail('truncated', null);
  const inNominal = rows.findIndex((r, k) => k > inIdx && r.text.startsWith('Nominale ISIN:'));
  if (inNominal === -1) return fail('truncated', null);

  const from = block(rows, outNominal, inIdx, fail);
  const to = block(rows, inNominal, rows.length, fail);

  // Jede Zeile mit Betrag außer der Belastung muss (der Umrechnungskurs „EUR/USD 1,18“ ist kein Betrag) eine lesbare Steuerzeile mit Minus sein.
  for (const r of rows.slice(outIdx)) {
    if (/\bEUR\s+\d/.test(r.text) && !TAX_LINE.test(r.text) && !r.text.startsWith('Zu Lasten Konto')) {
      return fail('unreadable_line', r.index);
    }
  }

  // Steuerzeilen mit Minus; die Belastung muss sie ergeben.
  const taxRows = rows.filter((r) => TAX_LINE.test(r.text));
  const taxCents = taxRows.reduce((sum, r) => sum + centsIn(r, fail), 0);
  const closing = rows.find((r) => r.text.startsWith('Zu Lasten Konto'));

  let valueDate = date;
  if (closing === undefined) {
    // Ohne Belastung gibt es keine Steuern; mit Steuern fehlt der Abschluss.
    if (taxRows.length > 0) return fail('truncated', null);
  } else {
    const valueDay = /Valuta:\s*(\d{2}\.\d{2}\.\d{4})/.exec(closing.text)?.[1];
    if (valueDay === undefined) return fail('unreadable_line', closing.index);
    valueDate = dayIn(valueDay, closing, fail);
    const booked = centsIn(closing, fail);
    if (options?.sums !== false && taxCents !== booked) return fail('document_mismatch', closing.index);
  }

  const doc: ExchangeDoc = {
    form: 'exchange',
    depot,
    ref,
    date,
    valueDate,
    from: { security: from.security, quantity: from.quantity },
    to: { security: to.security, quantity: to.quantity },
    taxCents,
  };
  return doc;
}

// Depotausgang über mehrere Seiten; je Wertpapierblock Handelstag und Valuta.
function parseTransfer(rows: Row[], fail: Fail): BrokerDocument {
  // Ohne alle Seiten fehlen Positionen.
  if (!pagesComplete(rows)) return fail('truncated', null);

  const nominals = rows.flatMap((r, k) => (r.text.startsWith('Nominale ISIN:') ? [k] : []));
  if (nominals.length === 0) return fail('truncated', null);
  // Keine Zeile darf zu keinem Block gehören oder einen Block doppelt besetzen (verstümmelte Nominale-Zeile).
  ownedBy(rows, nominals, /^STK /, fail);
  ownedBy(rows, nominals, /\bHandelstag:/, fail);
  ownedBy(rows, nominals, /\bValuta:/, fail);

  const positions: TransferPosition[] = nominals.map((start, n) => {
    const end = nominals[n + 1] ?? rows.length;
    const blk = block(rows, start, end, fail);
    const handel = rows.slice(start + 1, end).find((r) => r.text.includes('Handelstag:'));
    if (handel === undefined) return fail('truncated', null);
    const valuta = rows.slice(start + 1, end).find((r) => r.text.includes('Valuta:'));
    if (valuta === undefined) return fail('truncated', null);
    return {
      security: blk.security,
      quantity: blk.quantity,
      date: labelDay(handel, 'Handelstag:', fail),
      valueDate: labelDay(valuta, 'Valuta:', fail),
    };
  });

  const doc: TransferDoc = {
    form: 'transfer',
    depot: { broker: 'scalable', number: headNumber(rows, 'Depot-Nr.:', fail) },
    ref: headNumber(rows, 'Referenz-Nr.:', fail),
    direction: 'out',
    positions,
  };
  return doc;
}

export const baader: DocumentParser = {
  id: 'baader',

  // Beleg, wenn die Bank genannt ist und ein Belegtitel, eine Fusion oder eine Auslieferung vorkommt.
  detect(lines: Line[]): boolean {
    const texts = lines.map((l) => textOf(l.items));
    if (!texts.some((t) => t.includes(HEADER))) return false;
    return texts.some((t) => t.startsWith(TRADE_PREFIX) || FUSION.test(t)) || lines.some(hasFooter);
  },

  parse(lines: Line[], options?: { sums?: boolean }): BrokerDocument {
    const fail: Fail = failer(lines);
    const rows = rowsOf(lines);

    const titleIdx = rows.findIndex((r) => r.text.startsWith(TRADE_PREFIX));
    if (titleIdx !== -1) return parseBuy(rows, titleIdx, fail, options);
    if (rows.some((r) => FUSION.test(r.text))) return parseFusion(rows.filter((r) => r.page === 1), fail, options);
    if (rows.some(hasFooter)) return parseTransfer(rows, fail);
    return fail('unsupported', null);
  },
};
