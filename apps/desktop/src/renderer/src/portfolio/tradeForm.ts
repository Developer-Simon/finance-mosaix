import type { TradeEntry } from '@mosaix/core';
import { AmountParseError, parseAmountInput, parseDecimalInput } from '@mosaix/core/money';
import { valueOf, type Trade, type TradeKind } from '@mosaix/core/portfolio';
import { inputDecimal } from './format';

/** Eingabe des Dialogs „Vorgang eintragen“. Alle Felder sind Texte, bis `parseTrade` sie prüft. */
export interface TradeForm {
  kind: TradeKind;
  securityId: number | 'new'; newSecurity: { name: string; isin: string; symbol: string };
  depotId: number | 'new' | null; newDepot: string;
  /** Nur Übertrag: Zieldepot, „new“ für ein neues (Name in newToDepot), „foreign“ für ein fremdes, null solange nicht gewählt. */
  toDepotId: number | 'new' | 'foreign' | null; newToDepot: string;
  date: string; quantity: string; price: string; fee: string;
  amount: string; amountFixed: boolean;   // true: von Hand überschrieben
  splitOld: string; splitNew: string;
  /** Nur Kauf: kostenlose Gutschrift (Reward, Staking, Cashback) über 0 €. */
  free: boolean;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Zahl aus einer Eingabe mit `digits` Nachkommastellen. Leer oder ungültig ergibt null. */
function decimal(text: string, digits: number): number | null {
  if (text.trim() === '') return null;
  try {
    return parseDecimalInput(text, digits).value;
  } catch (error) {
    if (error instanceof AmountParseError) return null;
    throw error;
  }
}

/** Betrag in Cent. Leer oder ungültig ergibt null. */
function amount(text: string): number | null {
  if (text.trim() === '') return null;
  try {
    return parseAmountInput(text).cents;
  } catch (error) {
    if (error instanceof AmountParseError) return null;
    throw error;
  }
}

/** Gebühr in Cent. Leer ist null Euro, ungültig ergibt null. */
function fee(text: string): number | null {
  if (text.trim() === '') return 0;
  const cents = amount(text);
  return cents !== null && cents >= 0 ? cents : null;
}

/** Stichtag des Anfangsbestands: der Erste des Monats, höchstens heute. */
function openingDate(dates: { today: string; month: string }): string {
  const first = `${dates.month}-01`;
  return first <= dates.today ? first : dates.today;
}

function isDay(text: string): boolean {
  if (!DAY.test(text)) return false;
  return new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
}

/** Leere Eingabe für einen neuen Vorgang. Vorbelegt sind Art Kauf, heute und das Depot des letzten Vorgangs. */
export function emptyTrade(options: { today: string; month: string; securityId: number | null; lastDepotId: number | null }): TradeForm {
  return {
    kind: 'buy',
    securityId: options.securityId ?? 'new', newSecurity: { name: '', isin: '', symbol: '' },
    depotId: options.lastDepotId, newDepot: '',
    toDepotId: null, newToDepot: '',
    date: options.today, quantity: '', price: '', fee: '',
    amount: '', amountFixed: false,
    splitOld: '', splitNew: '',
    free: false,
  };
}

/** Eingabe für einen bestehenden Vorgang. Der Betrag gilt als von Hand gesetzt, wenn er nicht zu Stück, Kurs und Gebühr passt. */
export function formOfTrade(trade: Trade): TradeForm {
  const form: TradeForm = {
    kind: trade.kind,
    securityId: trade.securityId, newSecurity: { name: '', isin: '', symbol: '' },
    depotId: trade.depotId, newDepot: '',
    toDepotId: trade.kind === 'transfer' ? (trade.toDepotId ?? 'foreign') : null, newToDepot: '',
    date: trade.date,
    quantity: trade.quantity === 0 ? '' : inputDecimal(trade.quantity, 8),
    price: trade.priceMicro === null ? '' : inputDecimal(trade.priceMicro, 6),
    fee: inputDecimal(trade.feeCents, 2),
    amount: trade.amountCents === null ? '' : inputDecimal(trade.amountCents, 2),
    amountFixed: false,
    splitOld: trade.split ? String(trade.split.old) : '',
    splitNew: trade.split ? String(trade.split.new) : '',
    free: trade.kind === 'buy' && trade.amountCents === 0,
  };
  const computed = computedAmount(form);
  form.amountFixed = (trade.kind === 'buy' || trade.kind === 'sell') && (computed === null || computed !== trade.amountCents);
  return form;
}

/**
 * Art wechseln. Datum und Depot bleiben; nur der Wechsel zum Anfangsbestand setzt den Stichtag.
 * Ein anderer Art-Wechsel leert den Betrag und hebt die Handeingabe auf, sonst bliebe ein Betrag der alten Art stehen.
 */
export function withKindOf(form: TradeForm, kind: TradeKind, dates: { today: string; month: string }): TradeForm {
  const date = kind === 'open' && form.kind !== 'open' ? openingDate(dates) : form.date;
  if (kind === form.kind) return { ...form, date };
  return { ...form, kind, date, amount: '', amountFixed: false, free: false };
}

/** Betrag aus Stück, Kurs und Gebühr. Nur Kauf und Verkauf; sonst null. Der Verkauf rechnet nie unter null. */
export function computedAmount(form: TradeForm): number | null {
  if (form.kind !== 'buy' && form.kind !== 'sell') return null;
  const units = decimal(form.quantity, 8);
  const micro = decimal(form.price, 6);
  const gebuehr = fee(form.fee);
  if (units === null || micro === null || gebuehr === null || units < 0 || micro < 0) return null;
  const value = valueOf(units, micro);
  return form.kind === 'buy' ? value + gebuehr : Math.max(0, value - gebuehr);
}

/** Wertpapier für den Vorgang, oder null, wenn ein neues ohne Namen angelegt werden soll. */
function securityOf(form: TradeForm): TradeEntry['security'] | null {
  if (form.securityId !== 'new') return { id: form.securityId };
  const name = form.newSecurity.name.trim();
  if (name === '') return null;
  const isin = form.newSecurity.isin.trim();
  const symbol = form.newSecurity.symbol.trim();
  return { create: { name, isin: isin === '' ? null : isin, symbol: symbol === '' ? null : symbol } };
}

/** Depot für den Vorgang. `{ depot: null }` heißt ohne Depot; null heißt ungültig (neues Depot ohne Namen). */
function depotOf(form: TradeForm): { depot: TradeEntry['depot'] } | null {
  if (form.depotId === null) return { depot: null };
  if (form.depotId !== 'new') return { depot: { id: form.depotId } };
  const name = form.newDepot.trim();
  return name === '' ? null : { depot: { create: { name } } };
}

/** Ganze positive Zahl aus einer Eingabe, sonst null. */
function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value > 0 ? value : null;
}

/** Prüft die Eingabe und liefert den Vorgang für die Schnittstelle, oder null, solange etwas fehlt oder falsch ist. */
export function parseTrade(form: TradeForm, today: string): TradeEntry | null {
  if (!isDay(form.date) || form.date > today) return null;
  const security = securityOf(form);
  if (security === null) return null;
  const date = form.date;

  if (form.kind === 'split') {
    const old = wholeNumber(form.splitOld);
    const next = wholeNumber(form.splitNew);
    if (old === null || next === null || old === next) return null;
    return {
      kind: 'split', security, depot: null, date,
      quantity: 0, amountCents: null, feeCents: 0, priceMicro: null, split: { new: next, old },
    };
  }

  const depot = depotOf(form);
  if (depot === null) return null;

  if (form.kind === 'transfer') {
    // Übertrag: Quelle und Ziel sind Depots, sonst gibt es nur Stück und Datum. Ein fremdes Depot hat keine Id.
    const units = decimal(form.quantity, 8);
    if (units === null || units <= 0 || depot.depot === null || form.toDepotId === null) return null;
    let toDepot: TradeEntry['toDepot'] = null;
    if (form.toDepotId === 'new') {
      const name = form.newToDepot.trim();
      if (name === '') return null;
      toDepot = { create: { name } };
    } else if (form.toDepotId !== 'foreign') {
      if ('id' in depot.depot && depot.depot.id === form.toDepotId) return null;
      toDepot = { id: form.toDepotId };
    }
    return {
      kind: 'transfer', security, depot: depot.depot, toDepot, date,
      quantity: units, amountCents: null, feeCents: 0, priceMicro: null, split: null,
    };
  }

  if (form.kind === 'dividend') {
    const cents = amount(form.amount);
    if (cents === null || cents <= 0) return null;
    return {
      kind: 'dividend', security, depot: depot.depot, date,
      quantity: 0, amountCents: cents, feeCents: 0, priceMicro: null, split: null,
    };
  }

  const units = decimal(form.quantity, 8);
  if (units === null || units <= 0) return null;

  if (form.kind === 'open') {
    // Das Invest darf fehlen. Ist es angegeben, muss es gültig sein.
    let cents: number | null = null;
    if (form.amount.trim() !== '') {
      cents = amount(form.amount);
      if (cents === null || cents < 0) return null;
    }
    return {
      kind: 'open', security, depot: depot.depot, date,
      quantity: units, amountCents: cents, feeCents: 0, priceMicro: null, split: null,
    };
  }

  if (form.kind === 'buy' && form.free) {
    return {
      kind: 'buy', security, depot: depot.depot, date,
      quantity: units, amountCents: 0, feeCents: 0, priceMicro: null, split: null,
    };
  }

  // Kauf und Verkauf: Kurs darf fehlen, solange der Betrag von Hand gesetzt ist.
  let micro: number | null = null;
  if (form.price.trim() !== '') {
    micro = decimal(form.price, 6);
    if (micro === null || micro <= 0) return null;
  }
  const gebuehr = fee(form.fee);
  if (gebuehr === null) return null;
  const cents = form.amountFixed ? amount(form.amount) : computedAmount(form);
  if (cents === null || cents < 0) return null;
  return {
    kind: form.kind, security, depot: depot.depot, date,
    quantity: units, amountCents: cents, feeCents: gebuehr, priceMicro: micro, split: null,
  };
}
