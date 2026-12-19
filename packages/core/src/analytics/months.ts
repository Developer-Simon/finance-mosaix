/** Monate im Format `YYYY-MM`. Reine Arithmetik, keine Datenbank. */

function parse(month: string): { year: number; monthIndex: number } {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7)) - 1;
  return { year, monthIndex };
}

function format(year: number, monthIndex: number): string {
  const date = new Date(Date.UTC(year, monthIndex, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Geschlossener, aufsteigender Monatsbereich von `from` bis `to`. */
export function monthsBetween(from: string, to: string): string[] {
  const start = parse(from);
  const end = parse(to);
  const result: string[] = [];
  for (let year = start.year, m = start.monthIndex; year < end.year || (year === end.year && m <= end.monthIndex); ) {
    result.push(format(year, m));
    m += 1;
    if (m === 12) { m = 0; year += 1; }
  }
  return result;
}

/** `count` Monate, die mit `end` enden, aufsteigend. */
export function lastMonths(end: string, count: number): string[] {
  const { year, monthIndex } = parse(end);
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i--) result.push(format(year, monthIndex - i));
  return result;
}

export function previousMonth(month: string): string {
  const { year, monthIndex } = parse(month);
  return format(year, monthIndex - 1);
}
