import { describe, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory } from '../src/ledger/categories.ts';
import { separateTransaction } from '../src/ledger/combineActions.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { getTransaction, updateTransaction } from '../src/ledger/transactions.ts';
import { commitStatements, type RowDecision } from '../src/statements/commit.ts';
import type { StatementFile } from '../src/statements/accounts.ts';
import type { StatementGroup } from '../src/statements/groups.ts';
import { planStatements } from '../src/statements/plan.ts';
import { attachSuggestions } from '../src/statements/suggestions.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const GIRO = 'DE89370400440532013000';
const ZINS = 'Zinsbank Muster';
const STEUER = 'Finanzamt Muster';
const VERSICHERUNG = 'Versicherung Muster';

// Girokonto mit Bankkonto; die Auszüge dazu sind dann schon zugeordnet.
function setup(): { db: Db; h: LedgerHistory } {
  const db = freshDb();
  const ledger = createAccount(db, 'Girokonto');
  createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
  return { db, h: new LedgerHistory(db) };
}

const category = (db: Db, name: string, kind: 'income' | 'expense' = 'expense'): number =>
  createCategory(db, { name, parentId: null, kind }).id;

// Auszugszeile mit Gegenpartei; ohne Gegenpartei entscheidet der Vorgang.
function row(bookingDate: string, cents: number, counterparty: string | null, purpose: string): StatementLine {
  return {
    bookingDate, valueDate: bookingDate, cents, counterparty, counterpartyIban: null,
    operation: counterparty === null ? 'Ueberweisung' : 'Auftrag', purpose, rawText: purpose,
  };
}

interface Stmt {
  from: string;
  to: string;
  file: string;
  lines: StatementLine[];
  // Je Zeile eine Kategorie, in derselben Reihenfolge wie die Zeilen.
  categories?: (number | null)[];
  // Zeilen (Indizes), die zu je einer Buchung zusammengerechnet werden.
  combine?: number[][];
  text?: string;
}

// Übernimmt einen Auszug auf das Giro; jede Zeile wird neu gebucht, die Gruppen nach `combine`.
function commitStatement(db: Db, h: LedgerHistory, s: Stmt): void {
  const files: StatementFile[] = [statementFile(s.file, [account({ iban: GIRO, from: s.from, to: s.to, lines: s.lines })])];
  const keys = planStatements(db, files, {}).statements.flatMap((st) => st.rows.map((r) => r.key));
  const decisions: Record<string, RowDecision> = {};
  keys.forEach((key, i) => { decisions[key] = { booking: 'new', categoryId: s.categories?.[i] ?? null }; });
  const groups: StatementGroup[] = (s.combine ?? []).map((indices) => ({
    keys: indices.map((i) => keys[i]!), text: s.text ?? 'Gruppe', booking: 'new',
  }));
  commitStatements(db, h, () => 'backup.db', { files, accounts: {}, decisions, groups });
}

// Der Vormonat Februar: Zinsen und Steuer in einer Buchung, beide am 15.
function februar(zins: number, steuer: number): Stmt {
  return {
    from: '2025-02-01', to: '2025-02-28', file: 'februar.pdf',
    lines: [row('2025-02-15', 1200, ZINS, 'Zins Februar'), row('2025-02-15', -300, STEUER, 'Steuer Februar')],
    categories: [zins, steuer], combine: [[0, 1]], text: 'Zins und Steuer',
  };
}

// Plant einen ungespeicherten Auszug (Standard: März); Vorschläge werden angehängt.
async function planMarch(db: Db, lines: StatementLine[], from = '2025-03-01', to = '2025-03-31') {
  const files = [statementFile('plan.pdf', [account({ iban: GIRO, from, to, lines })])];
  return attachSuggestions(db, planStatements(db, files, {}));
}

describe('Kombinationen aus früheren Monaten', () => {
  test('suggests interest and tax as in the month before', async () => {
    const { db, h } = setup();
    const zins = category(db, 'Zinsen', 'income');
    const steuer = category(db, 'Steuern');
    commitStatement(db, h, februar(zins, steuer));
    const plan = await planMarch(db, [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz')]);
    const rows = plan.statements[0]!.rows;
    expect(plan.groups).toHaveLength(1);
    const [group] = plan.groups!;
    expect(group).toMatchObject({ month: '2025-03', sourceMonth: '2025-02', text: 'Zins und Steuer', sumCents: 850 });
    expect(group!.keys.sort()).toEqual(rows.map((r) => r.key).sort());
    expect(group!.id).toBe([...group!.keys].sort().join('\n'));
    expect(group!.categories).toEqual({ [rows[0]!.key]: zins, [rows[1]!.key]: steuer });
  });

  test('two payments to one party count as two', async () => {
    const { db, h } = setup();
    const wohnen = category(db, 'Wohnen');
    const nebenkosten = category(db, 'Nebenkosten');
    commitStatement(db, h, {
      from: '2025-02-01', to: '2025-02-28', file: 'februar.pdf',
      lines: [row('2025-02-01', -70000, VERSICHERUNG, 'Miete'), row('2025-02-01', -25000, VERSICHERUNG, 'Nebenkosten')],
      categories: [wohnen, nebenkosten], combine: [[0, 1]], text: 'Miete',
    });
    const plan = await planMarch(db, [row('2025-03-01', -25000, VERSICHERUNG, 'Nebenkosten'), row('2025-03-01', -70000, VERSICHERUNG, 'Miete')]);
    const rows = plan.statements[0]!.rows;
    expect(plan.groups).toHaveLength(1);
    const [group] = plan.groups!;
    expect(group!.keys).toHaveLength(2);
    expect(group!.sumCents).toBe(-95000);
    expect(group!.categories).toEqual({ [rows[0]!.key]: nebenkosten, [rows[1]!.key]: wohnen });
  });

  test('changed amounts are matched by purpose, then by size', async () => {
    const { db, h } = setup();
    const hausrat = category(db, 'Hausrat');
    const kfz = category(db, 'KFZ');
    commitStatement(db, h, {
      from: '2025-02-01', to: '2025-02-28', file: 'februar.pdf',
      lines: [row('2025-02-10', -100, VERSICHERUNG, 'Hausrat'), row('2025-02-10', -300, VERSICHERUNG, 'KFZ')],
      categories: [hausrat, kfz], combine: [[0, 1]], text: 'Versicherungen',
    });
    // Nach Größe läge -320 bei KFZ (-300); nach Zweck gehört -320 zu Hausrat.
    const plan = await planMarch(db, [row('2025-03-10', -320, VERSICHERUNG, 'Hausrat'), row('2025-03-10', -110, VERSICHERUNG, 'KFZ')]);
    const rows = plan.statements[0]!.rows;
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups![0]!.categories).toEqual({ [rows[0]!.key]: hausrat, [rows[1]!.key]: kfz });
  });

  test('one more payment to the party gives no suggestion', async () => {
    const { db, h } = setup();
    const hausrat = category(db, 'Hausrat');
    const kfz = category(db, 'KFZ');
    commitStatement(db, h, {
      from: '2025-02-01', to: '2025-02-28', file: 'februar.pdf',
      lines: [row('2025-02-10', -100, VERSICHERUNG, 'Hausrat'), row('2025-02-10', -300, VERSICHERUNG, 'KFZ')],
      categories: [hausrat, kfz], combine: [[0, 1]], text: 'Versicherungen',
    });
    const plan = await planMarch(db, [
      row('2025-03-10', -100, VERSICHERUNG, 'Hausrat'),
      row('2025-03-10', -300, VERSICHERUNG, 'KFZ'),
      row('2025-03-11', -50, VERSICHERUNG, 'Zusatz'),
    ]);
    expect(plan.groups).toEqual([]);
  });

  test('the latest month decides', async () => {
    const { db, h } = setup();
    const zins = category(db, 'Zinsen', 'income');
    const steuer = category(db, 'Steuern');
    commitStatement(db, h, februar(zins, steuer));
    // Im März sind Zins und Steuer getrennte Buchungen: der jüngste Monat mit beiden Gegenparteien hat keine Kombination.
    commitStatement(db, h, {
      from: '2025-03-01', to: '2025-03-31', file: 'maerz.pdf',
      lines: [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz')],
      categories: [zins, steuer],
    });
    const plan = await planMarch(db, [row('2025-04-15', 1000, ZINS, 'Zins April'), row('2025-04-15', -200, STEUER, 'Steuer April')], '2025-04-01', '2025-04-30');
    expect(plan.groups).toEqual([]);
  });

  test('undo and separating remove the suggestion', async () => {
    // Rückgängig machen des Imports.
    const undone = setup();
    commitStatement(undone.db, undone.h, februar(category(undone.db, 'Zinsen', 'income'), category(undone.db, 'Steuern')));
    const before = await planMarch(undone.db, [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz')]);
    expect(before.groups).toHaveLength(1);
    undone.h.undo();
    const afterUndo = await planMarch(undone.db, [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz')]);
    expect(afterUndo.groups).toEqual([]);

    // Trennen der Buchung.
    const separated = setup();
    commitStatement(separated.db, separated.h, februar(category(separated.db, 'Zinsen', 'income'), category(separated.db, 'Steuern')));
    const txId = (separated.db.prepare('SELECT transaction_id AS id FROM statement_sources WHERE transaction_id IS NOT NULL LIMIT 1').get() as { id: number }).id;
    separateTransaction(separated.db, separated.h, txId);
    const afterSeparate = await planMarch(separated.db, [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz')]);
    expect(afterSeparate.groups).toEqual([]);
  });

  test('a category changed later is used', async () => {
    const { db, h } = setup();
    const zins = category(db, 'Zinsen', 'income');
    const steuer = category(db, 'Steuern');
    const geschenke = category(db, 'Geschenke');
    commitStatement(db, h, februar(zins, steuer));
    const zinsSource = db.prepare('SELECT transaction_id AS txId, line_id AS lineId FROM statement_sources WHERE counterparty = ?')
      .get(ZINS) as { txId: number; lineId: number };
    const tx = getTransaction(db, zinsSource.txId);
    // Nur die Teilzeile des Zinsumsatzes bekommt eine neue Kategorie; die IDs bleiben, sonst verliert der Umsatz seine Teilzeile.
    updateTransaction(db, zinsSource.txId, {
      date: tx.date, dateIsEstimated: tx.dateIsEstimated, accountId: tx.accountId, text: tx.text, note: tx.note,
      lines: tx.lines.map((l) => ({
        id: l.id, amountCents: l.amountCents, expression: l.expression,
        categoryId: l.id === zinsSource.lineId ? geschenke : l.categoryId,
      })),
    });
    const plan = await planMarch(db, [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz')]);
    const rows = plan.statements[0]!.rows;
    expect(plan.groups![0]!.categories[rows[0]!.key]).toBe(geschenke);
  });

  test('lines without a party give no suggestion', async () => {
    const { db, h } = setup();
    commitStatement(db, h, februar(category(db, 'Zinsen', 'income'), category(db, 'Steuern')));
    // Ohne Gegenpartei und mit allgemeinem Vorgang hat die Zeile keinen Schlüssel.
    const plan = await planMarch(db, [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, null, 'Steuer Maerz')]);
    expect(plan.groups).toEqual([]);
  });

  test('a later month does not count as earlier', async () => {
    const { db, h } = setup();
    const zins = category(db, 'Zinsen', 'income');
    const steuer = category(db, 'Steuern');
    // Im Februar getrennt, im April zusammen: für den März zählt nur der Februar.
    commitStatement(db, h, {
      from: '2025-02-01', to: '2025-02-28', file: 'februar.pdf',
      lines: [row('2025-02-15', 1200, ZINS, 'Zins Februar'), row('2025-02-15', -300, STEUER, 'Steuer Februar')],
      categories: [zins, steuer],
    });
    commitStatement(db, h, {
      from: '2025-04-01', to: '2025-04-30', file: 'april.pdf',
      lines: [row('2025-04-15', 1000, ZINS, 'Zins April'), row('2025-04-15', -200, STEUER, 'Steuer April')],
      categories: [zins, steuer], combine: [[0, 1]], text: 'Zins und Steuer',
    });
    const plan = await planMarch(db, [row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz')]);
    expect(plan.groups).toEqual([]);
  });

  test('a statement over two months gets one suggestion per month', async () => {
    const { db, h } = setup();
    commitStatement(db, h, februar(category(db, 'Zinsen', 'income'), category(db, 'Steuern')));
    const plan = await planMarch(db, [
      row('2025-03-15', 1100, ZINS, 'Zins Maerz'), row('2025-03-15', -250, STEUER, 'Steuer Maerz'),
      row('2025-04-15', 1000, ZINS, 'Zins April'), row('2025-04-15', -200, STEUER, 'Steuer April'),
    ], '2025-03-01', '2025-04-30');
    expect(plan.groups!.map((g) => g.month)).toEqual(['2025-03', '2025-04']);
    expect(plan.groups!.every((g) => g.sourceMonth === '2025-02')).toBe(true);
  });
});
