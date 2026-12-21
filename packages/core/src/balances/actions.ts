import type { Db } from '../db/database';
import { BalancesIncompleteError, InvalidAmountError, NotFoundError, NothingToCorrectError } from '../errors';
import type { LedgerHistory } from '../ledger/history';
import { createCategory } from '../ledger/categories';
import { getTransaction } from '../ledger/transactions';
import type { BalanceValue, LineInput, TransactionInput } from '../ledger/types';
import { AmountParseError, parseAmountInput } from '../money';
import { balanceMonths, pendingCorrections } from './chain';
import { balanceReport } from './report';
import type { SplitProposal } from './report';

const CORRECTION_META_KEY = 'correction_category_id';

/** Letzter Tag des Monats als YYYY-MM-DD. */
function lastDay(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const day = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, '0')}`;
}

/**
 * Kategorie für Korrekturen: die gemerkte Id, solange es sie gibt. Sonst „Korrektur“ als Unterkategorie
 * von „Sonstiges“, wenn die Hauptkategorie Unterkategorien hat, sonst als Hauptkategorie. Die Id wird gemerkt.
 */
function correctionCategory(db: Db): number {
  const meta = db.prepare('SELECT value FROM meta WHERE key = ?').get(CORRECTION_META_KEY) as { value: string } | undefined;
  if (meta && db.prepare('SELECT 1 FROM categories WHERE id = ?').get(Number(meta.value))) return Number(meta.value);

  const sonstiges = db.prepare('SELECT id FROM categories WHERE parent_id IS NULL AND name = ? COLLATE NOCASE')
    .get('Sonstiges') as { id: number } | undefined;
  const hasChildren = sonstiges !== undefined && db.prepare('SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1').get(sonstiges.id);
  const parentId = hasChildren ? sonstiges!.id : null;

  const existing = db.prepare('SELECT id FROM categories WHERE parent_id IS ? AND name = ? COLLATE NOCASE')
    .get(parentId, 'Korrektur') as { id: number } | undefined;
  const id = existing?.id ?? createCategory(db, { name: 'Korrektur', parentId, kind: 'transfer' }).id;
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(CORRECTION_META_KEY, String(id));
  return id;
}

function correctionInput(
  month: string, accountId: number, text: string, categoryId: number, cents: number, lineId?: number,
): TransactionInput {
  const line: LineInput = lineId === undefined ? { categoryId, amountCents: cents } : { id: lineId, categoryId, amountCents: cents };
  return { date: lastDay(month), dateIsEstimated: false, accountId, text, isCorrection: true, lines: [line] };
}

/** Setzt den Stand eines Bankkontos im Monat. Leere Eingabe löscht ihn. Excel-Stand bleibt unberührt. */
export function setBalance(db: Db, history: LedgerHistory, bankAccountId: number, month: string, input: string): void {
  if (!db.prepare('SELECT 1 FROM bank_accounts WHERE id = ?').get(bankAccountId)) {
    throw new NotFoundError('The bank account was not found.');
  }
  const text = input.trim();
  let value: BalanceValue | null = null;
  if (text !== '') {
    try {
      const parsed = parseAmountInput(text);
      value = { cents: parsed.cents, expression: parsed.expression };
    } catch (err) {
      if (err instanceof AmountParseError) throw new InvalidAmountError(err.message);
      throw err;
    }
  }
  history.apply([{ type: 'setBalance', bankAccountId, month, value, source: 'manual' }]);
}

/**
 * Schlägt die Aufteilung des Monats vor. Konten mit Bankkonten bekommen Summe Bank minus Änderung des Monats,
 * die übrigen ihren fortgerechneten Anfang. Gibt es eine Excel-Summe, erhält deren Konto den Rest, ans Ende gestellt.
 */
export function proposeSplit(db: Db, month: string): SplitProposal {
  const report = balanceReport(db, month);
  if (!report.canSplit) throw new BalancesIncompleteError();
  const chain = balanceMonths(db, month, month)[0]!;
  const names = new Map((db.prepare('SELECT id, name FROM accounts').all() as { id: number; name: string }[])
    .map((r) => [r.id, r.name]));

  const amounts = new Map<number, number>();
  for (const group of report.groups) {
    const cents = group.rows.length > 0
      ? group.bankCents - (chain.change.get(group.accountId) ?? 0)
      : (chain.start.get(group.accountId) ?? 0);
    amounts.set(group.accountId, cents);
  }

  let remainderAccountId: number | null = null;
  const total = db.prepare('SELECT account_id, amount_cents FROM opening_totals WHERE month <= ? ORDER BY month DESC LIMIT 1')
    .get(month) as { account_id: number; amount_cents: number } | undefined;
  if (total) {
    remainderAccountId = total.account_id;
    let others = 0;
    for (const [accountId, cents] of amounts) if (accountId !== total.account_id) others += cents;
    // Delete und Set stellt den Rest ans Ende der Liste.
    amounts.delete(total.account_id);
    amounts.set(total.account_id, total.amount_cents - others);
  }

  return {
    month,
    amounts: [...amounts].map(([accountId, cents]) => ({ accountId, name: names.get(accountId) ?? '', cents })),
    remainderAccountId,
  };
}

export function applySplit(db: Db, history: LedgerHistory, month: string): void {
  const proposal = proposeSplit(db, month);
  history.apply([{
    type: 'setSplit',
    month,
    amounts: proposal.amounts.map(({ accountId, cents }) => ({ accountId, cents })),
  }]);
}

/**
 * Schließt die Differenz eines Kontos im Monat mit einer Korrektur am Monatsletzten.
 * Gibt es schon eine offene Korrektur des Kontos, wird deren Betrag um die Differenz angepasst, bei 0 gelöscht.
 */
export function applyCorrection(
  db: Db,
  history: LedgerHistory,
  args: { month: string; accountId: number; text: string; categoryId: number | null },
): void {
  const group = balanceReport(db, args.month).groups.find((g) => g.accountId === args.accountId);
  const diff = group?.diffCents ?? null;
  if (diff === null || diff === 0) throw new NothingToCorrectError();

  const categoryId = args.categoryId ?? correctionCategory(db);
  const open = pendingCorrections(db).find((p) => p.accountId === args.accountId && p.date.startsWith(`${args.month}-`));
  if (!open) {
    history.apply([{
      type: 'create',
      input: correctionInput(args.month, args.accountId, args.text, categoryId, diff),
    }]);
    return;
  }
  const cents = open.cents + diff;
  if (cents === 0) {
    history.apply([{ type: 'delete', id: open.transactionId }]);
    return;
  }
  const lineId = getTransaction(db, open.transactionId).lines[0]?.id;
  history.apply([{
    type: 'update',
    id: open.transactionId,
    input: correctionInput(args.month, args.accountId, args.text, categoryId, cents, lineId),
  }]);
}
