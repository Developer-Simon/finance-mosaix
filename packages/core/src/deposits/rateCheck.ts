import { rateAt, type RateChange } from '../balances/bankAccounts';
import { addMonths, monthOf } from './calc';

/** Vorschlag, weil die gebuchten Zinsen dauerhaft nicht zum eingetragenen Satz passen. */
export interface RateSuggestion { from: string; rateMilli: number; payments: number }

export interface RateCheckInput {
  /** Der angezeigte Monat. */
  month: string;
  payments: { date: string; cents: number }[];
  /** Kontostand am Monatsende. */
  stands: Map<string, number | null>;
  rate: { rateMilli: number | null; rateChanges: RateChange[] };
}

/** So viele Gutschriften in Folge müssen gleich abweichen. */
const MIN_RUN = 3;
/** Abweichung in Tausendstel Prozent, ab der der Satz nicht passt. */
const TOLERANCE = 200;
/** So weit dürfen die Sätze einer Folge auseinanderliegen. */
const SPREAD = 250;
/** Vorschläge auf 0,05 % gerundet. */
const STEP = 50;
/** Anteil, der nach Abgeltungsteuer und Solidaritätszuschlag bleibt. */
const AFTER_TAX = 1 - 0.26375;

const prevMonth = (month: string): string => monthOf(addMonths(`${month}-01`, -1));

/** Der letzte Monat, den eine Gutschrift abrechnet: bis zum 15. der Vormonat, sonst der eigene. */
const coveredUpTo = (date: string): string => (date.slice(8, 10) <= '15' ? prevMonth(date.slice(0, 7)) : date.slice(0, 7));

interface Period { from: string; to: string; months: number; implied: number; recorded: number | null }

/** Je Gutschriftenmonat der Jahreszinssatz, der zum mittleren Stand seit der vorigen Gutschrift passt. */
function periods(input: RateCheckInput): Period[] {
  const byEnd = new Map<string, number>();
  for (const p of input.payments.filter((x) => x.date.slice(0, 7) <= input.month)) byEnd.set(coveredUpTo(p.date), (byEnd.get(coveredUpTo(p.date)) ?? 0) + p.cents);
  const ends = [...byEnd.keys()].sort();
  const result: Period[] = [];
  for (let i = 1; i < ends.length; i += 1) {
    const to = ends[i]!;
    let sum = 0;
    let count = 0;
    let from = to;
    for (let m = to; m > ends[i - 1]! && count <= 12; m = prevMonth(m)) {
      const start = input.stands.get(prevMonth(m));
      const end = input.stands.get(m);
      if (start === undefined || start === null || end === undefined || end === null) { count = 13; break; }
      sum += (start + end) / 2;
      count += 1;
      from = m;
    }
    if (count > 12 || sum <= 0) continue;
    result.push({ from, to, months: count, implied: (byEnd.get(to)! * 12 * 100_000) / sum, recorded: rateAt(input.rate, `${to}-01`) });
  }
  return result;
}

function deviates(p: Period): boolean {
  if (p.recorded === null) return true;
  return Math.abs(p.implied - p.recorded) > TOLERANCE && Math.abs(p.implied - p.recorded * AFTER_TAX) > TOLERANCE;
}

export function suggestRate(input: RateCheckInput): RateSuggestion | null {
  const all = periods(input);
  const last = all.at(-1);
  if (!last || last.implied <= 0) return null;
  // Nur eine laufende Folge zählt: die nächste Gutschrift darf noch nicht überfällig sein.
  if (monthOf(addMonths(`${last.to}-01`, Math.max(2, last.months))) < input.month) return null;
  // Eine eingetragene Änderung ist neuer als ältere Gutschriften: die Folge beginnt frühestens in ihrem Monat.
  const since = input.rate.rateChanges.filter((c) => c.from <= `${input.month}-31`).at(-1)?.from.slice(0, 7) ?? '';
  const run: Period[] = [];
  for (const p of [...all].reverse()) {
    if (p.from < since || !deviates(p) || Math.abs(p.implied - last.implied) > SPREAD) break;
    run.unshift(p);
  }
  if (run.length < MIN_RUN) return null;
  const sorted = run.map((p) => p.implied).sort((a, b) => a - b);
  const rateMilli = Math.round(sorted[Math.floor(sorted.length / 2)]! / STEP) * STEP;
  if (rateMilli > 100_000) return null;
  return { from: `${run[0]!.from}-01`, rateMilli, payments: run.length };
}
