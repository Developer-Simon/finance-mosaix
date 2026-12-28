import { displayName, foldWords, normalizeParty } from '../suggestions/normalize';

export interface AliasBooking { id: number; date: string; cents: number; name: string }
export type TokenValue =
  | { type: 'booking'; date: string; cents: number; name: string }
  | { type: 'name'; text: string }
  | { type: 'amount'; cents: number };

// Faktoren für verschleierte Beträge: 13 bis 97, nicht durch 10 teilbar.
const FACTORS = Array.from({ length: 85 }, (_, i) => 13 + i).filter((f) => f % 10 !== 0);
// Beträge wie 1.234,56 und 1234,56 (Komma) sowie 1234.56 (Punkt). Bei der Punkt-Form ist ein folgender Punkt oder eine Ziffer ein Datum.
// Ein Minus davor gehört zum Betrag, aber nur, wenn ihm kein Buchstabe oder keine Ziffer vorausgeht.
const AMOUNT = /(?:(?<![\p{L}\p{N}])-(?=\d)|(?<![\d.,]))(?:(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})(?!\d|\.\d)|(\d+\.\d{2})(?![\d.]))/gu;
const TOKEN = /\[([^[\]]+)\]/g;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// 1 bis 26 als A bis Z, danach AA, AB ...
function letters(n: number): string {
  let s = '';
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s;
  return s;
}

function format(cents: number): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function parse(text: string): number | null {
  const m = /^(-?)(\d+)\.(\d{2})$/.exec(text);
  return m ? (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number(m[3])) : null;
}

/** Ersetzt Namen, Konten, Buchungen und Beträge durch Kürzel, bevor sie den Assistenten erreichen. */
export class Anonymizer {
  private readonly factor: number;
  private locked: boolean | null = null;
  private nameList: { key: string; text: string }[] = [];
  private accountList: string[] = [];
  private accountIndex = new Map<number, number>();
  private bookingList: AliasBooking[] = [];
  private bookingIndex = new Map<number, number>();
  private sourceList: AliasBooking[] = [];
  private sourceIndex = new Map<number, number>();

  constructor(random: () => number = Math.random) {
    this.factor = FACTORS[Math.min(FACTORS.length - 1, Math.floor(random() * FACTORS.length))]!;
  }

  get used(): boolean {
    return this.locked !== null;
  }

  get obscured(): boolean | null {
    return this.locked;
  }

  /** Legt die Betragsart fest. Spätere Aufrufe ändern nichts. */
  lock(obscure: boolean): void {
    if (this.locked === null) this.locked = obscure;
  }

  name(text: string): string | null {
    const trimmed = text.trim();
    if (trimmed === '') return null;
    const key = normalizeParty(trimmed) || foldWords(trimmed) || trimmed;
    let i = this.nameList.findIndex((n) => n.key === key);
    if (i < 0) {
      this.nameList.push({ key, text: trimmed });
      i = this.nameList.length - 1;
    }
    return `Name ${i + 1}`;
  }

  account(id: number, name: string): string {
    let i = this.accountIndex.get(id);
    if (i === undefined) {
      this.accountList.push(name.trim());
      i = this.accountList.length - 1;
      this.accountIndex.set(id, i);
    }
    return `Konto ${letters(i + 1)}`;
  }

  booking(booking: AliasBooking): string {
    return `b${this.slot(this.bookingList, this.bookingIndex, booking)}`;
  }

  source(source: AliasBooking): string {
    return `s${this.slot(this.sourceList, this.sourceIndex, source)}`;
  }

  amount(cents: number, obscure: boolean): string {
    return format(obscure ? cents * this.factor : cents);
  }

  outgoing(text: string, obscure: boolean): string {
    const terms = new Map<string, string>();
    const add = (term: string, alias: string): void => {
      const key = term.toLowerCase();
      if (term !== '' && !terms.has(key)) terms.set(key, alias);
    };

    // Erster Schlüssel-Begriff je Name, mit der Zahl der Namen, die ihn tragen.
    const owners = new Map<string, Set<number>>();
    this.nameList.forEach((n, i) => {
      const word = normalizeParty(n.text).split(' ')[0] ?? '';
      if (word === '') return;
      const set = owners.get(word) ?? new Set<number>();
      set.add(i);
      owners.set(word, set);
    });

    this.nameList.forEach((n, i) => {
      const alias = `[Name ${i + 1}]`;
      add(n.text, alias);
      add(displayName(n.text), alias);
      const word = normalizeParty(n.text).split(' ')[0] ?? '';
      if ((word.match(/\p{L}/gu)?.length ?? 0) >= 4 && owners.get(word)?.size === 1) add(word, alias);
    });
    this.accountList.forEach((name, i) => add(name, `[Konto ${letters(i + 1)}]`));

    let out = text;
    if (terms.size > 0) {
      const alternation = [...terms.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
      const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternation})(?![\\p{L}\\p{N}])`, 'giu');
      out = out.replace(pattern, (m) => terms.get(m.toLowerCase()) ?? m);
    }
    if (!obscure) return out;
    // Betrag wird mit dem Faktor umgerechnet und in Klammern geschrieben; ein schon geklammerter bleibt.
    return out.replace(AMOUNT, (m: string, _comma: string | undefined, _dot: string | undefined, offset: number, whole: string) => {
      if (whole[offset - 1] === '[' && whole[offset + m.length] === ']') return m;
      const negative = m.startsWith('-');
      const cents = Number(m.replace(/^-/, '').replace(/[.,]/g, ''));
      return `[${this.amount(negative ? -cents : cents, true)}]`;
    });
  }

  resolve(text: string): Record<string, TokenValue> {
    const out: Record<string, TokenValue> = {};
    for (const m of text.matchAll(TOKEN)) {
      const key = m[0];
      if (key in out) continue;
      const value = this.lookup(m[1]!);
      if (value) out[key] = value;
    }
    return out;
  }

  private slot(list: AliasBooking[], index: Map<number, number>, booking: AliasBooking): number {
    let i = index.get(booking.id);
    if (i === undefined) {
      list.push({ ...booking });
      i = list.length - 1;
      index.set(booking.id, i);
    } else {
      list[i] = { ...booking };
    }
    return i + 1;
  }

  private lookup(token: string): TokenValue | null {
    const bk = /^([bs])(\d+)$/.exec(token);
    if (bk) {
      const b = (bk[1] === 'b' ? this.bookingList : this.sourceList)[Number(bk[2]) - 1];
      return b ? { type: 'booking', date: b.date, cents: b.cents, name: b.name } : null;
    }
    const name = /^Name (\d+)$/.exec(token);
    if (name) {
      const n = this.nameList[Number(name[1]) - 1];
      return n ? { type: 'name', text: n.text } : null;
    }
    const account = /^Konto ([A-Z]+)$/.exec(token);
    if (account) {
      const i = this.accountList.findIndex((_, j) => letters(j + 1) === account[1]);
      return i >= 0 ? { type: 'name', text: this.accountList[i]! } : null;
    }
    if (/^-?\d+\.\d{2}$/.test(token)) {
      let c = parse(token);
      if (c === null) return null;
      if (this.locked === true) {
        if (c % this.factor !== 0) return null;
        c /= this.factor;
      }
      return { type: 'amount', cents: c };
    }
    return null;
  }
}
