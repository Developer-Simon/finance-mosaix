import type { DepositReport } from '@mosaix/core';

/** Eine Festgeld-Zeile des Berichts. */
export type DepositRow = DepositReport['deposits'][number];

/** Das Fenster umfasst drei Jahre, ab Januar des ersten Jahres. */
const WINDOW_MONTHS = 36;

/** Monate seit dem Fensterbeginn, Tage als Bruchteil des Monats. */
function monthsFrom(date: string, firstYear: number): number {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return (year - firstYear) * 12 + (month - 1) + (day - 1) / daysInMonth;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Lage im Fenster aus drei Jahren in Prozent, auf 0 bis 100 begrenzt. */
export function position(date: string, firstYear: number): number {
  return clamp((monthsFrom(date, firstYear) / WINDOW_MONTHS) * 100, 0, 100);
}

/** Stichtag der Zeitleiste: heute im laufenden Monat, sonst der letzte Tag des gezeigten Monats. */
export function referenceDate(month: string, today: string): string {
  if (today.startsWith(month)) return today;
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return `${month}-${days}`;
}

/** Sichtbar: fällig, ohne Vertragsdaten, Stand im Monat ungleich 0 oder Laufzeit berührt das Fenster. */
export function visibleDeposits(rows: readonly DepositRow[], firstYear: number): DepositRow[] {
  const windowStart = `${firstYear}-01-01`;
  const windowEnd = `${firstYear + 3}-01-01`;
  return rows.filter((row) => {
    if (row.due || row.deposit.terms === null || row.stand.cents !== 0) return true;
    // Ohne Fälligkeit läuft ein Sparplan weiter.
    return row.deposit.terms.start < windowEnd && (row.maturity === null || row.maturity > windowStart);
  });
}

export interface Lane {
  bar: { left: number; width: number; progress: number; cutStart: boolean; cutEnd: boolean; open?: boolean } | null;
  label: { kind: 'until' | 'due' | 'repaid' | 'ended' | 'no_terms' | 'open_end'; date: string | null; side: 'after' | 'inside'; at: number };
}

/** Anfang bzw. Ende eines Monats im Fenster in Prozent; Balken rechnen in ganzen Monaten. */
function monthEdge(date: string, firstYear: number, edge: 'start' | 'end'): number {
  const whole = Math.floor(monthsFrom(date, firstYear)) + (edge === 'end' ? 1 : 0);
  return clamp((whole / WINDOW_MONTHS) * 100, 0, 100);
}

/** Balken und Beschriftung einer Festgeld-Zeile im Fenster; der Fortschritt reicht bis `asOf`. */
export function laneOf(row: DepositRow, firstYear: number, today: string, asOf: string = today): Lane {
  const { deposit, maturity, closeDate, due } = row;
  const { terms } = deposit;
  const windowStart = `${firstYear}-01-01`;
  const windowEnd = `${firstYear + 3}-01-01`;

  let bar: Lane['bar'] = null;
  if (terms !== null && maturity !== null) {
    // Bei früherer Rückzahlung endet der Balken dort, sonst zur Fälligkeit.
    const end = closeDate !== null && closeDate < maturity ? closeDate : maturity;
    const from = terms.start > windowStart ? terms.start : windowStart;
    if (end >= windowStart && terms.start < windowEnd) {
      const left = monthEdge(from, firstYear, 'start');
      const width = (end < windowEnd ? monthEdge(end, firstYear, 'end') : 100) - left;
      const progress = width > 0 ? clamp((position(asOf, firstYear) - left) / width, 0, 1) : 0;
      bar = { left, width, progress, cutStart: terms.start < windowStart, cutEnd: end > windowEnd };
    }
  }

  // Sparplan ohne Ende: bis kurz hinter den Stichtag, dort fadet der Balken aus wie beim Tagesgeld.
  if (terms !== null && maturity === null && closeDate === null && terms.start < windowEnd) {
    const from = terms.start > windowStart ? terms.start : windowStart;
    const left = monthEdge(from, firstYear, 'start');
    const width = savingsWidth(firstYear, asOf) - left;
    if (width > 0) bar = { left, width, progress: 1, cutStart: terms.start < windowStart, cutEnd: true, open: true };
  }
  if (terms !== null && maturity === null && closeDate !== null && closeDate >= windowStart && terms.start < windowEnd) {
    const left = monthEdge(terms.start > windowStart ? terms.start : windowStart, firstYear, 'start');
    bar = { left, width: monthEdge(closeDate, firstYear, 'end') - left, progress: 1, cutStart: terms.start < windowStart, cutEnd: false };
  }

  // Ohne Vertragsdaten zählt, was bekannt ist: ab dem ersten Stand oder der ersten Buchung.
  if (terms === null && row.since !== null && row.since < windowEnd) {
    const left = monthEdge(row.since > windowStart ? row.since : windowStart, firstYear, 'start');
    const cutStart = row.since < windowStart;
    if (closeDate === null) {
      const width = savingsWidth(firstYear, asOf) - left;
      if (width > 0) bar = { left, width, progress: 1, cutStart, cutEnd: true, open: true };
    } else if (closeDate >= windowStart) {
      const width = monthEdge(closeDate, firstYear, 'end') - left;
      if (width > 0) bar = { left, width, progress: 1, cutStart, cutEnd: false };
    }
  }

  let kind: Lane['label']['kind'];
  let date: string | null;
  if (closeDate !== null) {
    kind = closeDate === deposit.closedOn ? 'ended' : 'repaid';
    date = closeDate;
  } else if (terms === null) {
    kind = 'no_terms';
    date = null;
  } else if (maturity === null) {
    kind = 'open_end';
    date = null;
  } else if (due) {
    kind = 'due';
    date = maturity;
  } else {
    kind = 'until';
    date = maturity;
  }

  let at = 0;
  if (bar !== null) {
    const barEnd = bar.left + bar.width;
    if (kind === 'due') at = Math.max(barEnd, position(today, firstYear));
    else if (kind === 'repaid' || kind === 'ended') at = Math.max(barEnd, position(date!, firstYear));
    else if (kind === 'open_end') at = Math.max(0, barEnd - 2);
    else at = barEnd;
  }

  return { bar, label: { kind, date, side: at > 74 ? 'inside' : 'after', at } };
}

/** Breite des Tagesgeld-Balkens: Lage des Stichtags plus sieben Prozent, höchstens 100. */
export function savingsWidth(firstYear: number, asOf: string): number {
  return Math.min(100, position(asOf, firstYear) + 7);
}
