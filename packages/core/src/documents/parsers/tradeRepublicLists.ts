import type { Line } from '@mosaix/anonymize/types';
import { failer, ibanIn, textOf, type Fail } from '../../statements/parsers/text.ts';
import type { BrokerDocument, DocumentParser, HoldingPosition, HoldingsDoc, InterestDoc } from '../types.ts';
import { cell, pagesComplete, rowsOf, type Row, type Span } from './rows.ts';
import { hasHeader, labelled } from './tradeRepublic.ts';
import { assertPrice, dayOf, decimalOf, digitsOf } from './values.ts';

// Trade Republic: Depotauszug, Vermögensübersicht und Zinsabrechnung. Depotbelege werden über alle Seiten gelesen,
// die Zinsabrechnung auf Seite 1, mit ihrer Buchung notfalls auf Seite 2.

const DEPOT_TITLE = 'DEPOTAUSZUG';
const OVERVIEW_TITLE = 'VERMÖGENSÜBERSICHT';
const INTEREST_TITLE = 'ABRECHNUNG ZINSEN';
const INTEREST_TAXES = 'ABRECHNUNG - ZINSEN';
const INTEREST_DIVIDENDS = 'ABRECHNUNG - DIVIDENDE';
// Zinssatz "2,25%" und Zeitraum "01.06.2025 - 16.06.2025" in der Tabelle der Zinsabrechnung.
const RATE_TEXT = /^(\d{1,2},\d{2})%$/;
const PERIOD_TEXT = /^(\d{2}\.\d{2}\.\d{4}) - (\d{2}\.\d{2}\.\d{4})$/;
// Spalten der Zinsabrechnung: Bezeichnung und Satz bei x 74, Zeitraum und Ertragsart bei 253, Buchungstag bei 342,
// Betrag rechtsbündig an 523.
const INTEREST = {
  label: [40, 240], period: [240, 440], amount: [440, Number.POSITIVE_INFINITY],
} as const;
// Ohne Satzwechsel steht keine eigene Tabelle "RATE DATUM": Satz und Zeitraum stehen in der Ertragszeile.
const COMBINED_HEAD = /RATE\s+DATUM\s+GESAMT$/;
const COMBINED = { rate: [240, 335], period: [335, 440] } as const;
// Stichtag in der Zeile unter dem Titel.
const DATE_LINE = /^zum (\d{2}\.\d{2}\.\d{4})$/;
// Summenzeile eines Depotauszugs oder Bereichs: Anzahl, im Depotauszug eine Beschriftung, Summe in EUR.
const SUMMARY = /^ANZAHL POSITIONEN: (\d+)(?: .*)? (\S+) EUR$/;
// Eine Position hat in der ersten Spalte eine Anzahl mit Einheit. Sätze, Fußzeilen und Kopfzeilen dort haben keine.
const SHARES = /(?:^|\s)Stk\.?$/;
const ISIN_LINE = /^ISIN: ([A-Z]{2}[A-Z0-9]{9}\d)$/;
// Betrag mit Komma; Seitenzahl und Fußzeilen haben keinen.
const AMOUNT_LIKE = /\d,\d{2}/;
const SYMBOL_LINE = /^[A-Z]{2,6}$/;
// Spalten in x-Punkte; die Spalte reicht von (einschließlich) bis (ausschließlich).
interface Columns { quantity: Span; name: Span; price: Span; value: Span }
// Depotauszug: Stück 74, Name 119, Kurs 235, Kaufwert 302, Gewinn 369, Kurswert rechts 522.
const DEPOT: Columns & { cost: Span; gain: Span } = {
  quantity: [60, 115], name: [115, 230], price: [230, 298], cost: [298, 365], gain: [365, 450], value: [450, Number.POSITIVE_INFINITY],
};
// Vermögensübersicht: Stück 74, Name 141, Kurs pro Stück 365, Kurswert rechts 522.
const OVERVIEW: Columns = {
  quantity: [60, 130], name: [130, 355], price: [355, 470], value: [470, Number.POSITIVE_INFINITY],
};

// true, wenn die Zeile eine Position beginnt.
const isPosition = (row: Row, columns: Columns): boolean => SHARES.test(cell(row, columns.quantity));

// Angaben unter einer Position (Index at in rows) bis zur nächsten Position: erstes Kursdatum, ISIN oder Kürzel.
// Das Kursdatum steht neben dem Namenszusatz, der ISIN oder dem Kürzel. Ein Seitenwechsel dazwischen stört nicht.
function detailsOf(rows: Row[], at: number, columns: Columns): { priceDate: string | null; isin: string | null; symbol: string | null } {
  let priceDate: string | null = null;
  let isin: string | null = null;
  for (let k = at + 1; k < rows.length && !isPosition(rows[k]!, columns); k++) {
    priceDate ??= dayOf(cell(rows[k]!, columns.price));
    isin ??= ISIN_LINE.exec(cell(rows[k]!, columns.name))?.[1] ?? null;
  }
  const next = rows[at + 1];
  const below = next === undefined ? '' : cell(next, columns.name);
  return { priceDate, isin, symbol: isin === null && SYMBOL_LINE.test(below) ? below : null };
}

// Betrag in Cent (Komma als Dezimaltrennzeichen, optional mit "EUR"); null, wenn nicht lesbar.
function centsOf(text: string): number | null {
  return decimalOf(text, 2, 'comma');
}

// Stichtag aus der Zeile unter dem Titel; fail bei fehlender oder unlesbarer Zeile.
function dateOf(rows: Row[], fail: Fail): string {
  const row = rows.find((r) => DATE_LINE.test(r.text));
  if (row === undefined) return fail('truncated', null);
  const day = dayOf(DATE_LINE.exec(row.text)![1]!);
  if (day === null) return fail('unreadable_line', row.index);
  return day;
}

// Depotauszug: Positionen mit Stück, Name, Kurs, Kaufwert und Kurswert; darunter Kursdatum und ISIN.
// Schluss: ANZAHL POSITIONEN mit Summe; Anzahl und Summe werden geprüft.
function parseDepot(rows: Row[], titleIdx: number, fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  if (!pagesComplete(rows)) return fail('truncated', null);
  const date = dateOf(rows, fail);
  const depotNumber = labelled(rows, 'DEPOT')?.value ?? null;

  const endIdx = rows.findIndex((r, k) => k > titleIdx && r.text.startsWith('ANZAHL POSITIONEN:'));
  if (endIdx === -1) return fail('truncated', null);
  const end = rows[endIdx]!;
  const summary = SUMMARY.exec(end.text);
  if (summary === null) return fail('unreadable_line', end.index);
  const count = Number(summary[1]);
  const total = centsOf(summary[2]!);
  if (total === null) return fail('unreadable_line', end.index);
  // Nach dem Schluss darf keine Position mehr folgen.
  for (const row of rows.slice(endIdx + 1)) {
    if (isPosition(row, DEPOT) || AMOUNT_LIKE.test(cell(row, DEPOT.value))) return fail('unreadable_line', row.index);
  }

  const body = rows.slice(titleIdx + 1, endIdx);
  const positions: HoldingPosition[] = [];
  for (let k = 0; k < body.length; k++) {
    const row = body[k]!;
    const quantityText = cell(row, DEPOT.quantity);
    // Zeilen ohne Stückzahl: Sätze, Tabellenkopf, Namensreste, ISIN, Verwahrangaben und Fußzeilen.
    // Ein Betrag ohne lesbare Stückzahl ist eine Position, die nicht lesbar ist; sie wird nicht übergangen.
    if (!isPosition(row, DEPOT)) {
      if (AMOUNT_LIKE.test(cell(row, DEPOT.value))) return fail('unreadable_line', row.index);
      continue;
    }

    const quantity = decimalOf(quantityText, 8, 'point');
    if (quantity === null || quantity <= 0) return fail('unreadable_line', row.index);
    const priceText = cell(row, DEPOT.price);
    const priceMicro = decimalOf(priceText, 6, 'comma');
    if (priceMicro === null) return fail('unreadable_line', row.index);
    const costText = cell(row, DEPOT.cost);
    const costCents = costText === '' ? null : centsOf(costText);
    if (costCents === null && costText !== '') return fail('unreadable_line', row.index);
    if (cell(row, DEPOT.gain) !== '' && centsOf(cell(row, DEPOT.gain)) === null) return fail('unreadable_line', row.index);
    const valueCents = centsOf(cell(row, DEPOT.value));
    if (valueCents === null) return fail('unreadable_line', row.index);
    const name = cell(row, DEPOT.name);

    const { priceDate, isin } = detailsOf(body, k, DEPOT);
    if (priceDate === null || isin === null) return fail('unreadable_line', row.index);

    if (options?.sums !== false && !assertPrice({
      quantity,
      quantityDigits: digitsOf(quantityText, 'point'),
      priceMicro,
      priceDigits: digitsOf(priceText, 'comma'),
      cents: valueCents,
    })) return fail('document_mismatch', row.index);

    positions.push({
      security: { name, isin, symbol: null },
      quantity,
      digits: digitsOf(quantityText, 'point'),
      priceMicro,
      priceDate,
      valueCents,
      costCents,
    });
  }

  if (options?.sums !== false) {
    if (positions.length !== count) return fail('document_mismatch', end.index);
    const sum = positions.reduce((acc, p) => acc + p.valueCents, 0);
    if (sum !== total) return fail('document_mismatch', end.index);
  }

  const doc: HoldingsDoc = {
    form: 'holdings',
    depot: { broker: 'trade_republic', number: depotNumber },
    date,
    scope: 'isin',
    positions,
    omitted: [],
  };
  return doc;
}

// Vermögensübersicht: GESAMT oben, je Bereich eine Tabelle mit Summenzeile. Der Bereich CASH hat keine Position und
// keine Summenzeile. Gezählt und summiert wird je Bereich; GESAMT muss die Summe aller Bereiche samt Cash sein.
function parseOverview(rows: Row[], titleIdx: number, fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  const sums = options?.sums !== false;
  if (!pagesComplete(rows)) return fail('truncated', null);
  const date = dateOf(rows, fail);
  const depotNumber = labelled(rows, 'DEPOT')?.value ?? null;

  const totalIdx = rows.findIndex((r, k) => k > titleIdx && r.text.startsWith('GESAMT'));
  if (totalIdx === -1) return fail('truncated', null);
  const totalRow = rows[totalIdx]!;
  const total = centsOf(cell(totalRow, OVERVIEW.value));
  if (total === null) return fail('unreadable_line', totalRow.index);

  const positions: HoldingPosition[] = [];
  // Offener Bereich: ab dem Tabellenkopf bis zur Summenzeile. cash: Beträge seit der Überschrift CASH.
  let area: { count: number; sum: number } | null = null;
  let cash: number | null = null;
  let inCash = false;
  let areas = 0;
  let allCents = 0;
  for (let k = totalIdx + 1; k < rows.length; k++) {
    const row = rows[k]!;
    if (row.text.startsWith('STK.')) {
      // Wiederholt sich der Tabellenkopf nach einem Seitenwechsel, geht der Bereich weiter.
      area ??= { count: 0, sum: 0 };
      inCash = false;
      continue;
    }
    if (row.text === 'CASH') {
      if (area !== null) return fail('truncated', null);
      inCash = true;
      continue;
    }
    if (row.text.startsWith('ANZAHL POSITIONEN:')) {
      const summary = SUMMARY.exec(row.text);
      const areaTotal = summary === null ? null : centsOf(summary[2]!);
      if (area === null || summary === null || areaTotal === null) return fail('unreadable_line', row.index);
      if (sums && (area.count !== Number(summary[1]) || area.sum !== areaTotal)) return fail('document_mismatch', row.index);
      allCents += area.sum;
      areas += 1;
      area = null;
      continue;
    }
    const valueText = cell(row, OVERVIEW.value);
    if (!isPosition(row, OVERVIEW)) {
      if (!AMOUNT_LIKE.test(valueText)) continue;
      // Betrag ohne Stückzahl: Barbestand im Bereich CASH, sonst ist die Zeile nicht lesbar.
      const cents = inCash ? centsOf(valueText) : null;
      if (cents === null) return fail('unreadable_line', row.index);
      cash = (cash ?? 0) + cents;
      continue;
    }

    if (area === null) return fail('unreadable_line', row.index);
    const quantityText = cell(row, OVERVIEW.quantity);
    const priceText = cell(row, OVERVIEW.price);
    const quantity = decimalOf(quantityText, 8, 'comma');
    const priceMicro = decimalOf(priceText, 6, 'comma');
    const valueCents = centsOf(valueText);
    const { priceDate, isin, symbol } = detailsOf(rows, k, OVERVIEW);
    if (quantity === null || quantity <= 0 || priceMicro === null || valueCents === null) return fail('unreadable_line', row.index);
    if (priceDate === null || (isin === null && symbol === null)) return fail('unreadable_line', row.index);

    if (sums && !assertPrice({
      quantity,
      quantityDigits: digitsOf(quantityText, 'comma'),
      priceMicro,
      priceDigits: digitsOf(priceText, 'comma'),
      cents: valueCents,
    })) return fail('document_mismatch', row.index);

    positions.push({
      security: { name: cell(row, OVERVIEW.name), isin, symbol },
      quantity,
      digits: digitsOf(quantityText, 'comma'),
      priceMicro,
      priceDate,
      valueCents,
      costCents: null,
    });
    area.count += 1;
    area.sum += valueCents;
  }
  // Bereich ohne Summenzeile oder CASH ohne Betrag: der Beleg ist abgeschnitten.
  if (area !== null || areas === 0 || (inCash && cash === null)) return fail('truncated', null);
  if (sums && allCents + (cash ?? 0) !== total) return fail('document_mismatch', totalRow.index);

  const doc: HoldingsDoc = {
    form: 'holdings',
    depot: { broker: 'trade_republic', number: depotNumber },
    date,
    scope: 'all',
    positions,
    omitted: cash === null ? [] : ['Cash'],
  };
  return doc;
}

// Zeilen der Zinsabrechnung: Seite 1. Passt die Buchung nicht mehr darauf, folgt sie von Seite 2, ohne die
// Fußzeilen von Seite 1 und den Seitenkopf von Seite 2. In diesen darf kein Betrag stehen.
function interestRows(rows: Row[], fail: Fail): Row[] {
  const first = rows.filter((r) => r.page === 1);
  if (first.some((r) => r.text === 'BUCHUNG')) return first;
  const second = rows.filter((r) => r.page === 2);
  const bookingIdx = second.findIndex((r) => r.text === 'BUCHUNG');
  const end = first.findLastIndex((r) => r.text.startsWith('Gesamt'));
  if (bookingIdx === -1 || end === -1) return first;
  const skipped = [...first.slice(end + 1), ...second.slice(0, bookingIdx)].find((r) => AMOUNT_LIKE.test(r.text));
  if (skipped !== undefined) return fail('unreadable_line', skipped.index);
  return [...first.slice(0, end + 1), ...second.slice(bookingIdx)];
}

// Zinsabrechnung: Zinssätze mit Zeiträumen, Erträge je Art und Gesamt; dann die Abschnitte Zinsen und Dividende mit
// Bemessungsgrundlage, Steuern und Gesamt, zuletzt die Buchung mit IBAN, Tag und Betrag in einer Zeile.
function parseInterest(rows: Row[], fail: Fail, options?: { sums?: boolean }): BrokerDocument {
  const sums = options?.sums !== false;
  const titleIdx = rows.findIndex((r) => r.text === INTEREST_TITLE);
  const date = dateOf(rows, fail);

  const tableIdx = rows.findIndex((r, k) => k > titleIdx && (r.text === 'RATE DATUM' || COMBINED_HEAD.test(r.text)));
  if (tableIdx === -1) return fail('truncated', null);
  const combined = COMBINED_HEAD.test(rows[tableIdx]!.text);
  // Zwischen Titel und Tabelle darf kein Zinssatz und kein Betrag stehen.
  for (const row of rows.slice(titleIdx + 1, tableIdx)) {
    if (AMOUNT_LIKE.test(row.text)) return fail('unreadable_line', row.index);
  }
  const totalIdx = rows.findIndex((r, k) => k > tableIdx && r.text.startsWith('Gesamt'));
  if (totalIdx === -1) return fail('truncated', null);

  // Zeilen bis Gesamt: Satz mit Zeitraum, Spaltenkopf der Erträge oder Ertrag mit Betrag.
  const periods: { from: string; to: string; rateMilli: number; index: number }[] = [];
  let gross = 0;
  for (const row of rows.slice(tableIdx + 1, totalIdx)) {
    const amountText = cell(row, INTEREST.amount);
    const rate = RATE_TEXT.exec(cell(row, combined ? COMBINED.rate : INTEREST.label));
    if (rate !== null) {
      const period = PERIOD_TEXT.exec(cell(row, combined ? COMBINED.period : INTEREST.period));
      // Im neuen Layout trägt die Zeile auch den Ertrag, sonst darf sie keinen Betrag haben.
      const cents = combined ? centsOf(amountText) : 0;
      if (period === null || cents === null || (!combined && amountText !== '')) return fail('unreadable_line', row.index);
      const from = dayOf(period[1]!);
      const to = dayOf(period[2]!);
      const rateMilli = decimalOf(rate[1]!, 3, 'comma');
      if (from === null || to === null || from > to || rateMilli === null) return fail('unreadable_line', row.index);
      periods.push({ from, to, rateMilli, index: row.index });
      gross += cents;
    } else if (amountText !== 'GESAMT') {
      // Zeile ohne lesbaren Satz oder Betrag: nicht übergehen.
      const cents = centsOf(amountText);
      if (cents === null) return fail('unreadable_line', row.index);
      gross += cents;
    }
  }
  if (periods.length === 0) return fail('truncated', null);

  const totalRow = rows[totalIdx]!;
  const totalCents = centsOf(cell(totalRow, INTEREST.amount));
  if (totalCents === null) return fail('unreadable_line', totalRow.index);
  if (sums && gross !== totalCents) return fail('document_mismatch', totalRow.index);

  // Zeiträume schließen lückenlos an und enden am Stichtag.
  for (let k = 1; k < periods.length; k++) {
    const p = periods[k]!;
    if (p.from !== dayAfter(periods[k - 1]!.to)) return fail('document_mismatch', p.index);
  }
  const last = periods[periods.length - 1]!;
  if (last.to !== date) return fail('document_mismatch', last.index);

  // Abschnitte bis zur Buchung: erste Zeile Bemessungsgrundlage, dann Steuern, zuletzt Gesamt.
  const bookingIdx = rows.findIndex((r, k) => k > totalIdx && r.text === 'BUCHUNG');
  if (bookingIdx === -1) return fail('truncated', null);
  const sections = new Map<string, { base: number; total: number }>();
  let open: { title: string; amounts: number[] } | null = null;
  for (const row of rows.slice(totalIdx + 1, bookingIdx)) {
    if (row.text === INTEREST_TAXES || row.text === INTEREST_DIVIDENDS) {
      // Ein zweiter Abschnitt derselben Art würde den ersten überschreiben.
      if (sections.has(row.text)) return fail('unreadable_line', row.index);
      // Abschnitt ohne Gesamt vor dem nächsten Abschnitt: der Beleg ist abgeschnitten.
      if (open !== null) return fail('truncated', null);
      open = { title: row.text, amounts: [] };
      continue;
    }
    if (row.text === 'POSITION BETRAG') continue;
    const cents = centsOf(cell(row, INTEREST.amount));
    // Zeile außerhalb eines Abschnitts oder ohne lesbaren Betrag: nicht übergehen.
    if (open === null || cents === null) return fail('unreadable_line', row.index);
    if (!row.text.startsWith('Gesamt')) {
      open.amounts.push(cents);
      continue;
    }
    if (open.amounts.length === 0) return fail('truncated', null);
    if (sums && open.amounts.reduce((acc, a) => acc + a, 0) !== cents) return fail('document_mismatch', row.index);
    sections.set(open.title, { base: open.amounts[0]!, total: cents });
    open = null;
  }
  if (open !== null) return fail('truncated', null);
  const interest = sections.get(INTEREST_TAXES);
  // Der Abschnitt Dividende darf fehlen, wenn die Übersicht keine Dividende nennt.
  const dividendRow = rows.slice(tableIdx + 1, totalIdx).find((r) => /\bDividende\b/.test(r.text));
  const noDividend = dividendRow === undefined || centsOf(cell(dividendRow, INTEREST.amount)) === 0;
  const dividend = sections.get(INTEREST_DIVIDENDS) ?? (noDividend ? { base: 0, total: 0 } : undefined);
  if (interest === undefined || dividend === undefined) return fail('truncated', null);
  if (sums && interest.base + dividend.base !== gross) return fail('document_mismatch', totalRow.index);
  const netCents = interest.total + dividend.total;

  // Buchung: Spaltenkopf, darunter IBAN, Buchungstag und Betrag in einer Zeile. Ein weiterer Betrag ist unlesbar.
  const booking = rows[bookingIdx + 2];
  if (booking === undefined) return fail('truncated', null);
  const iban = ibanIn({ ...booking, text: cell(booking, INTEREST.label) });
  const bookedOn = dayOf(cell(booking, INTEREST.period));
  const bookedCents = centsOf(cell(booking, INTEREST.amount));
  if (iban === null || bookedOn === null || bookedCents === null) return fail('unreadable_line', booking.index);
  for (const row of rows.slice(bookingIdx + 3)) {
    if (AMOUNT_LIKE.test(row.text)) return fail('unreadable_line', row.index);
  }
  if (sums && netCents !== bookedCents) return fail('document_mismatch', booking.index);

  const doc: InterestDoc = {
    form: 'interest',
    broker: 'trade_republic',
    iban,
    date,
    periods: periods.map(({ from, to, rateMilli }) => ({ from, to, rateMilli })),
    netCents,
    bookedOn,
  };
  return doc;
}

// Tag nach einem ISO-Datum (YYYY-MM-DD).
function dayAfter(iso: string): string {
  const next = new Date(`${iso}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export const tradeRepublicLists: DocumentParser = {
  id: 'trade_republic_lists',

  // Beleg, wenn die Bank oben steht und der Titel Depotauszug, Vermögensübersicht oder Zinsabrechnung ist.
  detect(lines: Line[]): boolean {
    if (!hasHeader(lines)) return false;
    const texts = lines.filter((l) => l.page === 1).map((l) => textOf(l.items));
    return texts.includes(DEPOT_TITLE) || texts.includes(OVERVIEW_TITLE) || texts.includes(INTEREST_TITLE);
  },

  parse(lines: Line[], options?: { sums?: boolean }): BrokerDocument {
    const fail: Fail = failer(lines);
    const rows = rowsOf(lines);

    if (rows.some((r) => r.page === 1 && r.text === INTEREST_TITLE)) {
      return parseInterest(interestRows(rows, fail), fail, options);
    }
    const titleIdx = rows.findIndex((r) => r.page === 1 && (r.text === DEPOT_TITLE || r.text === OVERVIEW_TITLE));
    if (titleIdx === -1) return fail('unsupported', null);
    if (rows[titleIdx]!.text === DEPOT_TITLE) return parseDepot(rows, titleIdx, fail, options);
    return parseOverview(rows, titleIdx, fail, options);
  },
};
