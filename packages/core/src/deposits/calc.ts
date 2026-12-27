import type { Credit, DepositData, DepositTerms, InterestEntry, StandAt } from './types';

const DAY_MS = 86_400_000;
const pad = (n: number): string => String(n).padStart(2, '0');
export const monthOf = (date: string): string => date.slice(0, 7);

/** Verschiebt ein Datum um Monate. Gibt es den Tag im Zielmonat nicht, gilt der letzte Tag. */
export function addMonths(date: string, count: number): string {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + count;
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(Number(date.slice(8, 10)), lastDay))}`;
}

export function addDays(date: string, count: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);
}

/** Fälligkeit; null bei einem Sparplan ohne Ende. */
export const maturityOf = (terms: DepositTerms): string | null =>
  terms.months === 0 ? null : addMonths(terms.start, terms.months);

/** So weit wird ein Sparplan ohne Ende gerechnet. */
const OPEN_MONTHS = 600;
const planMonths = (terms: DepositTerms): number => terms.months || OPEN_MONTHS;

/** Einzahlungen eines Sparplans, die erste am Beginn, keine mehr ab der Fälligkeit. */
export function paymentsOf(terms: DepositTerms): Credit[] {
  const { saving } = terms;
  if (saving === undefined) return [];
  const payments: Credit[] = [];
  for (let i = 0; i < planMonths(terms); i += saving.everyMonths) payments.push({ date: addMonths(terms.start, i), cents: saving.cents });
  return payments;
}

/** Sparplan: je Kalenderjahr die Zinsen auf das Guthaben jedes Monats, gutgeschrieben zum 31.12. oder zur Fälligkeit. */
function planCredits(terms: DepositTerms, saving: NonNullable<DepositTerms['saving']>): Credit[] {
  const maturity = maturityOf(terms);
  const total = planMonths(terms);
  const credits: Credit[] = [];
  const divisor = 1_200_000n;
  let balance = terms.principalCents;
  let weighted = 0n;
  for (let i = 0; i < total; i++) {
    if (i % saving.everyMonths === 0) balance += saving.cents;
    weighted += BigInt(balance) * BigInt(terms.rateMilli);
    const year = addMonths(terms.start, i).slice(0, 4);
    if (i < total - 1 && addMonths(terms.start, i + 1).slice(0, 4) === year) continue;
    const cents = Number((weighted * 2n + divisor) / (divisor * 2n));
    const yearEnd = `${year}-12-31`;
    credits.push({ date: maturity !== null && maturity < yearEnd ? maturity : yearEnd, cents });
    balance += cents;
    weighted = 0n;
  }
  return credits;
}

/** Betrag × Zinssatz × Monate / 12, kaufmännisch auf Cent gerundet. rateMilli: 2750 = 2,75 %. */
export function interestCents(cents: number, rateMilli: number, months: number): number {
  const divisor = 1_200_000n;
  return Number((BigInt(cents) * BigInt(rateMilli) * BigInt(months) * 2n + divisor) / (divisor * 2n));
}

/** Zinsgutschriften nach Vertrag, aufsteigend. Die letzte liegt immer auf der Fälligkeit. */
export function creditsOf(terms: DepositTerms): Credit[] {
  if (terms.saving !== undefined) return planCredits(terms, terms.saving);
  if (terms.mode === 'end') {
    return [{ date: addMonths(terms.start, terms.months), cents: interestCents(terms.principalCents, terms.rateMilli, terms.months) }];
  }
  const credits: Credit[] = [];
  let base = terms.principalCents;
  for (let done = 0; done < terms.months;) {
    const part = Math.min(12, terms.months - done);
    done += part;
    const cents = interestCents(base, terms.rateMilli, part);
    credits.push({ date: addMonths(terms.start, done), cents });
    if (terms.mode === 'compound') base += cents;
  }
  return credits;
}

/** Tag der Rückzahlung: früheste verknüpfte Rückzahlung, sonst von Hand beendet, sonst null. */
export function closeDateOf(data: DepositData): string | null {
  const dates = data.links.filter((l) => l.role === 'repayment').map((l) => l.date).sort();
  return dates[0] ?? data.deposit.closedOn;
}

export function isDue(data: DepositData, today: string): boolean {
  const { terms } = data.deposit;
  if (terms === null || closeDateOf(data) !== null) return false;
  const maturity = maturityOf(terms);
  return maturity !== null && maturity <= today;
}

/** Fortgerechneter Stand: letzter echter Stand vor `month` (oder Anlagebetrag) plus passende Gutschriften und Raten. */
function carried(data: DepositData, month: string, include: (credit: Credit) => boolean): number {
  const { terms } = data.deposit;
  const real = data.stands
    .filter((s) => s.value !== null && s.month < month)
    .sort((a, b) => (a.month < b.month ? 1 : -1))[0];
  const base = real?.value?.cents ?? terms?.principalCents ?? 0;
  if (terms === null || terms.mode === 'payout') return base;
  return [...creditsOf(terms), ...paymentsOf(terms)]
    .filter((c) => (real === undefined || monthOf(c.date) > real.month) && include(c))
    .reduce((sum, c) => sum + c.cents, base);
}

/** Stand am Ende des Monats. */
export function standAt(data: DepositData, month: string): StandAt {
  const { terms } = data.deposit;
  const close = closeDateOf(data);
  const none: StandAt = { cents: 0, expression: null, kind: 'computed' };
  if (close !== null && month >= monthOf(close)) return none;
  if (terms !== null && month < monthOf(terms.start)) return none;
  const real = data.stands.find((s) => s.month === month && s.value !== null);
  if (real?.value) return { cents: real.value.cents, expression: real.value.expression, kind: real.source };
  return { cents: carried(data, month, (c) => monthOf(c.date) <= month), expression: null, kind: 'computed' };
}

/** Stand unmittelbar vor `date`, immer ohne die Gutschrift zur Fälligkeit. */
export function standBefore(data: DepositData, date: string): number {
  const { terms } = data.deposit;
  const maturity = terms === null ? null : maturityOf(terms);
  const month = monthOf(maturity !== null && maturity < date ? maturity : date);
  return carried(data, month, (c) => c.date < date && c.date !== maturity);
}

/** Eine Gutschrift gilt als gebucht, wenn eine Zinsbuchung 5 Tage davor bis 31 Tage danach verknüpft ist. */
export function creditIsLinked(data: DepositData, credit: Credit): boolean {
  return data.links.some((l) => l.role === 'interest' && l.date >= addDays(credit.date, -5) && l.date <= addDays(credit.date, 31));
}

/** Erhaltene und erwartete Zinsen, nach Monat sortiert. */
export function interestOf(data: DepositData, today: string): InterestEntry[] {
  const { terms } = data.deposit;
  const close = closeDateOf(data);
  const entries: InterestEntry[] = data.links
    .filter((l) => l.role === 'interest')
    .map((l) => ({ month: monthOf(l.date), cents: l.cents, received: true }));
  const repaid = data.links.filter((l) => l.role === 'repayment');
  if (repaid.length > 0 && close !== null) {
    const cents = repaid.reduce((sum, l) => sum + l.cents, 0) - standBefore(data, close);
    if (cents !== 0) entries.push({ month: monthOf(close), cents, received: true });
  }
  // Eingeordnete Monate ersetzen die berechnete Gutschrift desselben Monats.
  const classified = new Set<string>();
  for (const stand of data.stands) {
    if (!stand.kind || stand.value === null) continue;
    if (repaid.length > 0 && close !== null && monthOf(close) === stand.month) continue;
    classified.add(stand.month);
    // Die Rate des Monats ist weder Zins noch eigene Ein-/Auszahlung.
    const paid = terms === null ? 0 : paymentsOf(terms)
      .filter((p) => monthOf(p.date) === stand.month).reduce((sum, p) => sum + p.cents, 0);
    const cents = stand.value.cents - standAt(data, monthOf(addMonths(`${stand.month}-01`, -1))).cents - paid;
    if (stand.kind === 'interest' && cents !== 0) entries.push({ month: stand.month, cents, received: true });
  }
  if (terms !== null) {
    const maturity = maturityOf(terms);
    for (const credit of creditsOf(terms)) {
      if (close !== null && credit.date > close) continue;
      if (terms.mode !== 'payout' && classified.has(monthOf(credit.date))) continue;
      if (terms.mode === 'payout') {
        if (creditIsLinked(data, credit) || (credit.date === maturity && repaid.length > 0)) continue;
        entries.push({ month: monthOf(credit.date), cents: credit.cents, received: false });
      } else if (credit.date === maturity) {
        // Mit verknüpfter Rückzahlung zählt oben der überwiesene Betrag.
        if (repaid.length > 0) continue;
        entries.push({ month: monthOf(credit.date), cents: credit.cents, received: close !== null });
      } else {
        entries.push({ month: monthOf(credit.date), cents: credit.cents, received: credit.date <= today });
      }
    }
  }
  return entries.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
}
