import { maskText } from './mask';
import type { AttachedRow, DataScope, SentTransaction } from './types';

/** Betrag in Cent als Text mit zwei Nachkommastellen, ohne Vorzeichen. */
function formatAbs(cents: number): string {
  const abs = Math.abs(cents);
  return `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Reduziert die Zeilen auf die freigegebenen Felder. Texte laufen durch maskText. */
export function projectRows(rows: readonly AttachedRow[], scope: DataScope): SentTransaction[] {
  const { fields } = scope;
  return rows.map((row, index) => {
    const out: SentTransaction = { ref: `u${index + 1}` };

    // Bei mergedText steht der Zweck in counterparty, deshalb nur mit beiden Angaben.
    const counterpartyOn = row.mergedText ? fields.counterparty && fields.purpose : fields.counterparty;
    if (counterpartyOn && row.counterparty) {
      const text = maskText(row.counterparty);
      if (text) out.counterparty = text;
    }

    if (fields.purpose) {
      const text = maskText([row.operation, row.purpose].filter((part) => part !== '').join(' · '));
      if (text) out.purpose = text;
    }

    if (fields.direction) out.direction = row.cents < 0 ? 'out' : 'in';
    if (fields.amount) out.amount = formatAbs(row.cents);
    if (fields.date && row.date) out.date = row.date;

    if (fields.account && row.accountName) {
      const text = maskText(row.accountName);
      if (text) out.account = text;
    }

    return out;
  });
}

/** Zählt Zeilen mit mergedText, bei denen nur eine der beiden Angaben freigegeben ist. */
export function withheldCount(rows: readonly AttachedRow[], scope: DataScope): number {
  return rows.filter((row) => row.mergedText && scope.fields.counterparty !== scope.fields.purpose).length;
}
