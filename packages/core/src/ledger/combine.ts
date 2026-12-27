import type { LineInput, TransactionInput } from './types';

/** Grund, warum Teile nicht zusammengerechnet werden können. Die Reihenfolge entspricht der Prüfreihenfolge. */
export type CombineBlock = 'too_few' | 'account' | 'month' | 'transfer' | 'correction' | 'linked' | 'deposit';

export interface CombinePart {
  date: string; dateIsEstimated: boolean; accountId: number; text: string; note: string;
  lines: { categoryId: number | null; amountCents: number; expression: string | null }[];
  transfer: boolean; correction: boolean; linked: boolean;
  /** Festgelder der Buchung aus deposit_links mit ihrem Anteil; ganze Verknüpfung = Buchungsbetrag. Fehlt beim Auszug-Import. */
  deposits?: { depositId: number; cents: number }[];
}

const MAX_EXPRESSION = 200;
const MAX_NOTE = 2000;

/** Erster Grund, der das Zusammenrechnen verbietet, sonst null. */
export function combineBlock(parts: readonly CombinePart[]): CombineBlock | null {
  const [first] = parts;
  if (parts.length < 2 || !first) return 'too_few';
  if (parts.some((p) => p.accountId !== first.accountId)) return 'account';
  if (parts.some((p) => p.date.slice(0, 7) !== first.date.slice(0, 7))) return 'month';
  if (parts.some((p) => p.transfer)) return 'transfer';
  if (parts.some((p) => p.correction)) return 'correction';
  if (parts.some((p) => p.linked)) return 'linked';
  // Mehrere Festgelder sind nur zusammen, wenn jeder Anteil das Vorzeichen der Gesamtsumme hat.
  const deposits = parts.flatMap((p) => p.deposits ?? []);
  const total = parts.reduce((sum, p) => sum + partTotal(p), 0);
  if (new Set(deposits.map((d) => d.depositId)).size > 1
    && deposits.some((d) => d.cents === 0 || Math.sign(d.cents) !== Math.sign(total))) return 'deposit';
  // Die Anteile zusammen dürfen den Betrag der Sammelbuchung nicht übersteigen.
  const shareMagnitude = deposits.reduce((sum, d) => sum + Math.abs(d.cents), 0);
  if (shareMagnitude > Math.abs(total)) return 'deposit';
  return null;
}

function partTotal(part: CombinePart): number {
  return part.lines.reduce((sum, l) => sum + l.amountCents, 0);
}

/** Index des Hauptteils: größter Betrag, bei Gleichstand frühestes Datum, dann kleinster Index. */
export function mainPart(parts: readonly CombinePart[]): number {
  let best = 0;
  let bestAbs = 0;
  let bestDate = '';
  parts.forEach((p, i) => {
    const abs = Math.abs(partTotal(p));
    if (i === 0 || abs > bestAbs || (abs === bestAbs && p.date < bestDate)) {
      best = i;
      bestAbs = abs;
      bestDate = p.date;
    }
  });
  return best;
}

/** Verbindet Notizen mit Zeilenumbruch. Eine Notiz, die das Limit sprengt, entfällt. */
export function joinNotes(notes: readonly string[]): string {
  let result = '';
  for (const note of notes) {
    if (!note) continue;
    const candidate = result ? `${result}\n${note}` : note;
    if (candidate.length > MAX_NOTE) continue;
    result = candidate;
  }
  return result;
}

/** 410 → "4,10", -108000 → "-1080,00" (ohne Tausenderpunkt). */
function formatPlain(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/** Glieder einer reinen Summenformel in Cent („=-700,00-250,00“ → [-70000, -25000]), sonst null. */
export function sumTerms(expression: string | null, amountCents: number): number[] | null {
  if (expression === null || !/^=\s*[+-]?\s*\d+(?:,\d{1,2})?(?:\s*[+-]\s*\d+(?:,\d{1,2})?)+\s*$/.test(expression)) return null;
  const terms = [...expression.matchAll(/([+-]?)\s*(\d+)(?:,(\d{1,2}))?/g)].map(([, sign, euros, frac]) =>
    (sign === '-' ? -1 : 1) * (Number(euros) * 100 + Number((frac ?? '').padEnd(2, '0'))));
  return terms.reduce((sum, c) => sum + c, 0) === amountCents ? terms : null;
}

/** Ausdruck aus Centbeträgen, Glieder schon in der gewünschten Reihenfolge. */
function formulaOf(amounts: readonly number[]): string {
  const [head = 0, ...rest] = amounts;
  const tail = rest.map((c) => (c < 0 ? `-${formatPlain(-c)}` : `+${formatPlain(c)}`)).join('');
  return `=${formatPlain(head)}${tail}`;
}

const byDateAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

interface Entry { part: number; line: number; date: string; amountCents: number; expression: string | null }

/**
 * Fasst die Teilzeilen nach Kategorie zusammen. lineOf[Teil][Teilzeile] ist die Position in input.lines.
 */
export function combineParts(parts: readonly CombinePart[]): { input: TransactionInput; lineOf: number[][] } {
  const groups = new Map<number | null, Entry[]>();
  parts.forEach((p, part) => p.lines.forEach((l, line) => {
    const entry: Entry = { part, line, date: p.date, amountCents: l.amountCents, expression: l.expression };
    const group = groups.get(l.categoryId);
    if (group) group.push(entry);
    else groups.set(l.categoryId, [entry]);
  }));

  // Gruppen absteigend nach Betrag, bei Gleichstand in Reihenfolge des Auftretens (Map und sort sind stabil).
  const ordered = [...groups].map(([categoryId, members]) => ({
    categoryId, members, sum: members.reduce((s, e) => s + e.amountCents, 0),
  })).sort((a, b) => Math.abs(b.sum) - Math.abs(a.sum));

  const positions = new Map<string, number>();
  const lines: LineInput[] = ordered.map(({ categoryId, members, sum }, position) => {
    for (const e of members) positions.set(`${e.part}:${e.line}`, position);
    const [only] = members;
    if (members.length === 1 && only) {
      return { categoryId, amountCents: sum, expression: only.expression };
    }
    const sorted = [...members].sort((a, b) => byDateAsc(a.date, b.date) || Math.abs(b.amountCents) - Math.abs(a.amountCents));
    // Vorhandene Summenformeln gehen mit ihren Gliedern ein, damit die Einzelbeträge für den Abgleich erhalten bleiben.
    const detailed = formulaOf(sorted.flatMap((e) => sumTerms(e.expression, e.amountCents) ?? [e.amountCents]));
    const plain = formulaOf(sorted.map((e) => e.amountCents));
    const expression = [detailed, plain].find((f) => f.length <= MAX_EXPRESSION) ?? null;
    return { categoryId, amountCents: sum, expression };
  });
  const lineOf = parts.map((p, part) => p.lines.map((_, line) => positions.get(`${part}:${line}`) ?? -1));

  // Notizen in Datumsreihenfolge, Hauptteil bestimmt Datum, Text und Konto.
  const main = parts[mainPart(parts)];
  if (!main) throw new RangeError('combineParts braucht mindestens einen Teil');
  const byDate = [...parts].sort((a, b) => byDateAsc(a.date, b.date));
  return {
    input: {
      date: main.date,
      dateIsEstimated: main.dateIsEstimated,
      accountId: main.accountId,
      text: main.text,
      note: joinNotes(byDate.map((p) => p.note)),
      totalCents: null,
      lines,
    },
    lineOf,
  };
}
