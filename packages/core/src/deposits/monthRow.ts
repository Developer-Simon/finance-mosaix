import type { BalanceValue } from '../ledger/types';
import { addMonths, closeDateOf, creditsOf, maturityOf, monthOf, standAt } from './calc';
import type { DepositData } from './types';

/** Eine Festgeld-Zeile eines Monats. Es gilt immer: startCents + movesCents + interestCents = stand.cents */
export interface DepositMonthRow {
  name: string;
  rateMilli: number | null;
  maturity: string | null;
  startCents: number;
  movesCents: number;
  interestCents: number;
  stand: BalanceValue;
}

const kindOf = (data: DepositData, month: string) =>
  data.stands.find((s) => s.month === month && s.value !== null)?.kind ?? null;

/** null, wenn am Ende des Vormonats und des Monats nichts angelegt ist. */
export function depositMonthRow(data: DepositData, month: string): DepositMonthRow | null {
  const { deposit } = data;
  const { terms } = deposit;
  const startCents = standAt(data, monthOf(addMonths(`${month}-01`, -1))).cents;
  const stand = standAt(data, month);
  if (startCents === 0 && stand.cents === 0) return null;

  const close = closeDateOf(data);
  const repaid = data.links.filter((l) => l.role === 'repayment');
  let interestCents: number;
  let movesCents: number;
  if (repaid.length > 0 && close !== null && monthOf(close) === month) {
    // Rückzahlung in diesem Monat: der Rest über den Anfangsstand sind die Zinsen
    const sum = repaid.reduce((total, l) => total + l.cents, 0);
    interestCents = sum - startCents;
    movesCents = -sum;
  } else if (kindOf(data, month) !== null) {
    // Von Hand eingeordnet: die ganze Veränderung ist Zins oder Ein-/Auszahlung
    interestCents = kindOf(data, month) === 'interest' ? stand.cents - startCents : 0;
    movesCents = stand.cents - startCents - interestCents;
  } else {
    // Zinsen nur bei Zinsart end und compound, bei beendetem Festgeld nur bis zum Ende
    interestCents = terms === null || terms.mode === 'payout'
      ? 0
      : creditsOf(terms)
        .filter((c) => monthOf(c.date) === month && (close === null || c.date <= close))
        .reduce((total, c) => total + c.cents, 0);
    movesCents = stand.cents - startCents - interestCents;
  }

  return {
    name: deposit.name,
    rateMilli: terms?.rateMilli ?? null,
    maturity: terms === null ? null : maturityOf(terms),
    startCents,
    movesCents,
    interestCents,
    stand: { cents: stand.cents, expression: stand.expression },
  };
}
