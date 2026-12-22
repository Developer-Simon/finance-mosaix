import { describe, expect, test } from 'vitest';
import { createBankAccount } from '../src/balances/bankAccounts.ts';
import { UnresolvedConflictsError } from '../src/errors.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { createCategory } from '../src/ledger/categories.ts';
import { LedgerHistory } from '../src/ledger/history.ts';
import { createTransaction, deleteTransaction, getTransaction, listTransactions } from '../src/ledger/transactions.ts';
import { commitStatements, type RowDecision, type StatementCommitRequest } from '../src/statements/commit.ts';
import type { StatementFile } from '../src/statements/accounts.ts';
import type { StatementGroup } from '../src/statements/groups.ts';
import { planStatements } from '../src/statements/plan.ts';
import { fingerprintOf } from '../src/statements/store.ts';
import type { StatementLine } from '../src/statements/types.ts';
import { account, freshDb, statementFile } from './statement-helpers.ts';

type Db = ReturnType<typeof freshDb>;

const GIRO = 'DE89370400440532013000';
const TAGESGELD = 'DE62370400440532013001';

// Auszugsbuchung mit Standardwerten (Bäckerei am 5. März, Giro).
function line(over: Partial<StatementLine> = {}): StatementLine {
  return {
    bookingDate: '2025-03-05', valueDate: '2025-03-05', cents: -350, counterparty: 'Bäckerei',
    counterpartyIban: null, operation: 'Kartenzahlung', purpose: 'Kaffee', rawText: 'KARTENZAHLUNG KAFFEE',
    ...over,
  };
}

// Girokonto mit Buchungskonto und Bankkonto; die Auszüge dazu sind dann schon zugeordnet.
function girokonto(db: Db): number {
  const ledger = createAccount(db, 'Girokonto');
  createBankAccount(db, { name: 'Giro', iban: GIRO, accountId: ledger.id });
  return ledger.id;
}

function tagesgeld(db: Db): number {
  const ledger = createAccount(db, 'Tagesgeld');
  createBankAccount(db, { name: 'Tagesgeld', iban: TAGESGELD, accountId: ledger.id });
  return ledger.id;
}

function setup(): { db: Db; h: LedgerHistory; accountId: number } {
  const db = freshDb();
  const accountId = girokonto(db);
  return { db, h: new LedgerHistory(db), accountId };
}

// Ein Auszug auf dem Giro mit den gegebenen Zeilen.
function march(lines: StatementLine[], fileName = 'maerz.pdf'): StatementFile[] {
  return [statementFile(fileName, [account({ iban: GIRO, lines })])];
}

const count = (db: Db, sql: string): number => (db.prepare(sql).get() as { n: number }).n;

// Schlüssel aller Zeilen des Imports, ohne Entscheidungen geplant.
function keysOf(db: Db, files: StatementFile[]): string[] {
  return planStatements(db, files, {}).statements.flatMap((s) => s.rows.map((r) => r.key));
}

// Jede Zeile wird neu gebucht; so bleibt die Prüfung der Entscheidungen aus dem Spiel.
function decide(keys: string[], extra: Record<string, RowDecision> = {}): Record<string, RowDecision> {
  const decisions: Record<string, RowDecision> = {};
  for (const key of keys) decisions[key] = { booking: 'new', ...extra[key] };
  return decisions;
}

// Ein Rückruf, der die Anzahl der Sicherungen zählt.
function spyBackup(): { backup: () => string; calls: () => number } {
  let calls = 0;
  return { backup: () => { calls += 1; return 'backup.db'; }, calls: () => calls };
}

function commit(db: Db, h: LedgerHistory, files: StatementFile[], groups: StatementGroup[], decisions: Record<string, RowDecision>) {
  const request: StatementCommitRequest = { files, accounts: {}, decisions, groups };
  return commitStatements(db, h, () => 'backup.db', request);
}

describe('Gruppen im Import übernehmen', () => {
  test('a group becomes one booking with all lines', () => {
    const { db, h } = setup();
    const files = march([
      line({ cents: 410, purpose: 'Zinsen', rawText: 'ZINSEN', bookingDate: '2025-03-31', valueDate: '2025-03-31' }),
      line({ cents: -108, purpose: 'Steuer', rawText: 'STEUER', bookingDate: '2025-03-31', valueDate: '2025-03-31' }),
    ]);
    const keys = keysOf(db, files);
    const result = commit(db, h, files, [{ keys, text: 'Zinsen', booking: 'new' }], decide(keys));
    expect(result.created).toBe(1);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(1);
    // Beide Auszugszeilen zeigen auf die Teilzeile ihrer Buchung.
    expect(count(db, 'SELECT COUNT(*) AS n FROM statement_sources WHERE line_id IS NOT NULL AND transaction_id IS NOT NULL')).toBe(2);
    const tx = listTransactions(db, {})[0]!;
    expect(tx.lines.reduce((sum, l) => sum + l.amountCents, 0)).toBe(302);
  });

  test('categories decide between one amount and parts', () => {
    // Gleiche Kategorie: eine Teilzeile mit der Summe.
    const same = setup();
    const zinsen = createCategory(same.db, { name: 'Zinsen', parentId: null }).id;
    const filesSame = march([
      line({ cents: 410, purpose: 'Zinsen', rawText: 'ZINSEN', bookingDate: '2025-03-31', valueDate: '2025-03-31' }),
      line({ cents: -108, purpose: 'Steuer', rawText: 'STEUER', bookingDate: '2025-03-31', valueDate: '2025-03-31' }),
    ]);
    const keysSame = keysOf(same.db, filesSame);
    commit(same.db, same.h, filesSame, [{ keys: keysSame, text: 'Zinsen', booking: 'new' }],
      decide(keysSame, { [keysSame[0]!]: { categoryId: zinsen }, [keysSame[1]!]: { categoryId: zinsen } }));
    expect(listTransactions(same.db, {})[0]!.lines).toHaveLength(1);

    // Verschiedene Kategorien: zwei Teilzeilen.
    const parts = setup();
    const zins = createCategory(parts.db, { name: 'Zinsen', parentId: null }).id;
    const steuer = createCategory(parts.db, { name: 'Steuern', parentId: null }).id;
    const filesParts = march([
      line({ cents: 410, purpose: 'Zinsen', rawText: 'ZINSEN', bookingDate: '2025-03-31', valueDate: '2025-03-31' }),
      line({ cents: -108, purpose: 'Steuer', rawText: 'STEUER', bookingDate: '2025-03-31', valueDate: '2025-03-31' }),
    ]);
    const keysParts = keysOf(parts.db, filesParts);
    commit(parts.db, parts.h, filesParts, [{ keys: keysParts, text: 'Zinsen', booking: 'new' }],
      decide(keysParts, { [keysParts[0]!]: { categoryId: zins }, [keysParts[1]!]: { categoryId: steuer } }));
    const txParts = listTransactions(parts.db, {})[0]!;
    expect(txParts.lines).toHaveLength(2);
    expect(txParts.lines.map((l) => l.amountCents).sort((a, b) => a - b)).toEqual([-108, 410]);
  });

  test('one undo removes the whole import', () => {
    const { db, h } = setup();
    const files = march([line({ cents: -100, purpose: 'Brot' }), line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen' })]);
    const keys = keysOf(db, files);
    const result = commit(db, h, files, [{ keys, text: 'Einkauf', booking: 'new' }], decide(keys));
    expect(result.created).toBe(1);

    h.undo();
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statement_sources')).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM statements')).toBe(0);
  });

  test('a repeated import finds every line of the group', () => {
    const { db, h } = setup();
    const files = march([line({ cents: -100, purpose: 'Brot' }), line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen' })]);
    const keys = keysOf(db, files);
    commit(db, h, files, [{ keys, text: 'Einkauf', booking: 'new' }], decide(keys));
    const txCount = count(db, 'SELECT COUNT(*) AS n FROM transactions');

    const again = commit(db, h, files, [], {});
    expect(again.created).toBe(0);
    expect(again.linked).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(txCount);
  });

  test('month balances match an import without groups', () => {
    const lines = [
      line({ cents: -100, purpose: 'Brot' }),
      line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen' }),
      line({ cents: 1000, bookingDate: '2025-03-20', valueDate: '2025-03-20', purpose: 'Lohn' }),
    ];
    const grouped = setup();
    const filesGrouped = march(lines);
    const keys = keysOf(grouped.db, filesGrouped);
    commit(grouped.db, grouped.h, filesGrouped, [{ keys: keys.slice(0, 2), text: 'Einkauf', booking: 'new' }], decide(keys));

    const plain = setup();
    const filesPlain = march(lines);
    commit(plain.db, plain.h, filesPlain, [], decide(keysOf(plain.db, filesPlain)));

    const monthSums = (db: Db) => db.prepare(
      'SELECT SUBSTR(t.date, 1, 7) AS month, SUM(l.amount_cents) AS total FROM transaction_lines l JOIN transactions t ON t.id = l.transaction_id GROUP BY month ORDER BY month',
    ).all();
    expect(monthSums(grouped.db)).toEqual(monthSums(plain.db));
  });

  test('a group links to an existing booking with its sum', () => {
    const { db, h, accountId } = setup();
    const hand = createTransaction(db, { date: '2025-03-05', accountId, text: 'Miete', lines: [{ categoryId: null, amountCents: -95000 }] });
    const files = march([
      line({ cents: -70000, bookingDate: '2025-03-03', valueDate: '2025-03-03', purpose: 'Miete Teil 1', rawText: 'MIETE 1' }),
      line({ cents: -25000, bookingDate: '2025-03-05', valueDate: '2025-03-05', purpose: 'Miete Teil 2', rawText: 'MIETE 2' }),
    ]);
    const keys = keysOf(db, files);
    const result = commit(db, h, files, [{ keys, text: 'Miete', booking: { link: hand.id } }], decide(keys));
    expect(result.linked).toBe(1);
    expect(result.created).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(1);
    expect(count(db, `SELECT COUNT(*) AS n FROM statement_sources WHERE transaction_id = ${hand.id}`)).toBe(2);
  });

  test('linking keeps text, categories and amounts', () => {
    const { db, h, accountId } = setup();
    const wohnen = createCategory(db, { name: 'Wohnen', parentId: null }).id;
    const hand = createTransaction(db, { date: '2025-03-05', accountId, text: 'Miete', lines: [{ categoryId: wohnen, amountCents: -95000 }] });
    const files = march([
      line({ cents: -70000, bookingDate: '2025-03-03', valueDate: '2025-03-03', purpose: 'Miete Teil 1', rawText: 'MIETE 1' }),
      line({ cents: -25000, bookingDate: '2025-03-05', valueDate: '2025-03-05', purpose: 'Miete Teil 2', rawText: 'MIETE 2' }),
    ]);
    const keys = keysOf(db, files);
    commit(db, h, files, [{ keys, text: 'Anderer Text', booking: { link: hand.id } }], decide(keys));
    const tx = getTransaction(db, hand.id);
    expect(tx.text).toBe('Miete');
    expect(tx.lines).toHaveLength(1);
    expect(tx.lines[0]!.categoryId).toBe(wohnen);
    expect(tx.lines[0]!.amountCents).toBe(-95000);
    // Der Auszugstext steht in der Notiz, die vorhandene Buchung bleibt sonst unverändert.
    expect(tx.note).toContain('MIETE 1');
    expect(tx.note).toContain('MIETE 2');
    expect(tx.date).toBe('2025-03-03');
  });

  test('lines deleted earlier can join a group', () => {
    const { db, h } = setup();
    const files = march([
      line({ cents: -100, purpose: 'Brot', rawText: 'BROT' }),
      line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen', rawText: 'KUCHEN' }),
    ]);
    const [brot, kuchen] = planStatements(db, files, {}).statements[0]!.rows;
    // Brot wird übersprungen, Kuchen gebucht und danach gelöscht.
    commit(db, h, files, [], { [brot!.key]: { booking: 'skip' }, [kuchen!.key]: { booking: 'new' } });
    const kuchenTx = (db.prepare('SELECT transaction_id AS id FROM statement_sources WHERE fingerprint = ?')
      .get(fingerprintOf(kuchen!)) as { id: number }).id;
    deleteTransaction(db, kuchenTx);

    const keys = [brot!.key, kuchen!.key];
    const result = commit(db, h, files, [{ keys, text: 'Einkauf', booking: 'new' }], decide(keys));
    expect(result.created).toBe(1);
    const stored = db.prepare('SELECT DISTINCT transaction_id AS tx FROM statement_sources WHERE fingerprint IN (?, ?)')
      .all(fingerprintOf(brot!), fingerprintOf(kuchen!)) as { tx: number | null }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tx).not.toBeNull();
  });

  test('a group over two statements of one account is one booking', () => {
    const { db, h } = setup();
    const files = [
      statementFile('eins.pdf', [account({ iban: GIRO, lines: [line({ cents: -100, purpose: 'Brot', rawText: 'BROT' })] })]),
      statementFile('zwei.pdf', [account({ iban: GIRO, lines: [line({ cents: -250, purpose: 'Kuchen', rawText: 'KUCHEN' })] })]),
    ];
    const keys = keysOf(db, files);
    expect(keys).toHaveLength(2);
    const result = commit(db, h, files, [{ keys, text: 'Einkauf', booking: 'new' }], decide(keys));
    expect(result.created).toBe(1);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(1);
    const txIds = db.prepare('SELECT DISTINCT transaction_id AS tx FROM statement_sources').all() as { tx: number | null }[];
    expect(txIds).toHaveLength(1);
    expect(txIds[0]!.tx).not.toBeNull();
  });

  test('linking a split booking points each line to its part', () => {
    const { db, h, accountId } = setup();
    const wohnen = createCategory(db, { name: 'Wohnen', parentId: null }).id;
    const nebenkosten = createCategory(db, { name: 'Nebenkosten', parentId: null }).id;
    const hand = createTransaction(db, {
      date: '2025-03-01', accountId, text: 'Miete', note: 'Alte Notiz',
      lines: [{ categoryId: wohnen, amountCents: -70000 }, { categoryId: nebenkosten, amountCents: -25000 }],
    });
    const linesBefore = getTransaction(db, hand.id).lines.map((l) => ({ categoryId: l.categoryId, amountCents: l.amountCents }));
    const files = march([
      line({ cents: -70000, bookingDate: '2025-03-03', valueDate: '2025-03-03', purpose: 'Miete', rawText: 'MIETE' }),
      line({ cents: -25000, bookingDate: '2025-03-05', valueDate: '2025-03-05', purpose: 'Nebenkosten', rawText: 'NEBENKOSTEN' }),
    ]);
    const rows = planStatements(db, files, {}).statements[0]!.rows;
    const keys = rows.map((r) => r.key);
    commit(db, h, files, [{ keys, text: 'Miete', booking: { link: hand.id } }], decide(keys));

    const after = getTransaction(db, hand.id);
    expect(after.lines.map((l) => ({ categoryId: l.categoryId, amountCents: l.amountCents }))).toEqual(linesBefore);
    const lineIdOf = (row: (typeof rows)[number]): number | null => (db.prepare('SELECT line_id AS id FROM statement_sources WHERE fingerprint = ?')
      .get(fingerprintOf(row)) as { id: number | null }).id;
    const partOf = (cents: number) => after.lines.find((l) => l.amountCents === cents)!.id;
    expect(lineIdOf(rows[0]!)).toBe(partOf(-70000));
    expect(lineIdOf(rows[1]!)).toBe(partOf(-25000));

    h.undo();
    const restored = getTransaction(db, hand.id);
    expect(restored.date).toBe('2025-03-01');
    expect(restored.note).toBe('Alte Notiz');
    expect(count(db, 'SELECT COUNT(*) AS n FROM statement_sources')).toBe(0);
  });

  // Jeder Fall baut seinen eigenen Zustand; die Sicherung darf dabei nicht laufen.
  const base = (lines: StatementLine[] = [line({ cents: -100, purpose: 'Brot' }), line({ cents: -250, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Kuchen' })]) => {
    const { db, h, accountId } = setup();
    const files = march(lines);
    return { db, h, accountId, files, keys: keysOf(db, files) };
  };
  type Built = { db: Db; h: LedgerHistory; files: StatementFile[]; groups: StatementGroup[]; decisions: Record<string, RowDecision> };
  const rejects: { name: string; message: string; build: () => Built }[] = [
    {
      name: 'a row in two groups', message: 'Eine Zeile steht in zwei Gruppen.',
      build: () => {
        const b = base();
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys),
          groups: [{ keys: b.keys, text: 'Eins', booking: 'new' }, { keys: [b.keys[0]!], text: 'Zwei', booking: 'new' }] };
      },
    },
    {
      name: 'an unknown key', message: 'Eine Gruppe passt zu keiner Zeile.',
      build: () => {
        const b = base();
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys),
          groups: [{ keys: [...b.keys, 'DE00|unbekannt|1'], text: 'Eins', booking: 'new' }] };
      },
    },
    {
      name: 'a skipped row', message: 'Eine Zeile der Gruppe wird nicht neu gebucht.',
      build: () => {
        const b = base();
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys, { [b.keys[0]!]: { booking: 'skip' } }),
          groups: [{ keys: b.keys, text: 'Eins', booking: 'new' }] };
      },
    },
    {
      name: 'two accounts', message: 'Die Zeilen lassen sich nicht zusammenrechnen.',
      build: () => {
        const b = base();
        tagesgeld(b.db);
        const files = [
          statementFile('giro.pdf', [account({ iban: GIRO, lines: [line({ cents: -100, purpose: 'Brot' })] })]),
          statementFile('spar.pdf', [account({ iban: TAGESGELD, name: 'Tagesgeld', kind: 'savings', lines: [line({ cents: -250, purpose: 'Kuchen', rawText: 'KUCHEN' })] })]),
        ];
        const keys = keysOf(b.db, files);
        return { db: b.db, h: b.h, files, decisions: decide(keys), groups: [{ keys, text: 'Eins', booking: 'new' }] };
      },
    },
    {
      name: 'two months', message: 'Die Zeilen lassen sich nicht zusammenrechnen.',
      build: () => {
        const b = base();
        const files = [statementFile('feb-maerz.pdf', [account({ iban: GIRO, from: '2025-02-01', to: '2025-03-31', lines: [
          line({ cents: -100, bookingDate: '2025-02-28', valueDate: '2025-02-28', purpose: 'Brot', rawText: 'BROT' }),
          line({ cents: -250, purpose: 'Kuchen', rawText: 'KUCHEN' }),
        ] })])];
        const keys = keysOf(b.db, files);
        return { db: b.db, h: b.h, files, decisions: decide(keys), groups: [{ keys, text: 'Eins', booking: 'new' }] };
      },
    },
    {
      name: 'a link that is not a candidate', message: 'Die verknüpfte Buchung passt nicht zur Gruppe.',
      build: () => {
        const b = base();
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys),
          groups: [{ keys: b.keys, text: 'Eins', booking: { link: 999999 } }] };
      },
    },
    {
      name: 'a link on a single row', message: 'Eine Zeile der Gruppe wird nicht neu gebucht.',
      build: () => {
        const b = base();
        const hand = createTransaction(b.db, { date: '2025-03-05', accountId: b.accountId, text: 'Brot', lines: [{ categoryId: null, amountCents: -100 }] });
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys, { [b.keys[0]!]: { booking: { link: hand.id } } }),
          groups: [{ keys: b.keys, text: 'Eins', booking: 'new' }] };
      },
    },
    {
      name: 'a single line', message: 'Die Zeilen lassen sich nicht zusammenrechnen.',
      build: () => {
        const b = base();
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys), groups: [{ keys: [b.keys[0]!], text: 'Eins', booking: 'new' }] };
      },
    },
    {
      name: 'a text that is too long', message: 'Der Text der Gruppe ist zu lang.',
      build: () => {
        const b = base();
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys), groups: [{ keys: b.keys, text: 'x'.repeat(201), booking: 'new' }] };
      },
    },
    {
      name: 'a partner in the group', message: 'Die Zeilen lassen sich nicht zusammenrechnen.',
      build: () => {
        // Giro: Übertrag von -250 auf das Tagesgeld, dazu eine normale Zeile im selben Monat.
        const { db, h } = setup();
        tagesgeld(db);
        const files = [
          statementFile('giro.pdf', [account({ iban: GIRO, lines: [
            line({ cents: -250, purpose: 'Übertrag', rawText: 'UEBERTRAG', counterpartyIban: TAGESGELD }),
            line({ cents: -100, bookingDate: '2025-03-07', valueDate: '2025-03-07', purpose: 'Brot', rawText: 'BROT' }),
          ] })]),
          statementFile('spar.pdf', [account({ iban: TAGESGELD, name: 'Tagesgeld', kind: 'savings', lines: [
            line({ cents: 250, purpose: 'Übertrag', rawText: 'UEBERTRAG', counterpartyIban: GIRO }),
          ] })]),
        ];
        const giro = planStatements(db, files, {}).statements.find((s) => s.rows.length === 2)!;
        const [transfer, brot] = giro.rows;
        expect(transfer!.partner).not.toBeNull();
        return { db, h, files, decisions: decide([transfer!.key, brot!.key]), groups: [{ keys: [transfer!.key, brot!.key], text: 'Eins', booking: 'new' }] };
      },
    },
    {
      name: 'a booking linked by two groups', message: 'Dieselbe Buchung ist zweimal verknüpft.',
      build: () => {
        const b = base([
          line({ cents: -100, purpose: 'Brot', rawText: 'BROT' }),
          line({ cents: -250, purpose: 'Kuchen', rawText: 'KUCHEN' }),
          line({ cents: -150, purpose: 'Milch', rawText: 'MILCH' }),
          line({ cents: -200, purpose: 'Butter', rawText: 'BUTTER' }),
        ]);
        const hand = createTransaction(b.db, { date: '2025-03-05', accountId: b.accountId, text: 'Einkauf', lines: [{ categoryId: null, amountCents: -350 }] });
        return { db: b.db, h: b.h, files: b.files, decisions: decide(b.keys),
          groups: [
            { keys: b.keys.slice(0, 2), text: 'Eins', booking: { link: hand.id } },
            { keys: b.keys.slice(2, 4), text: 'Zwei', booking: { link: hand.id } },
          ] };
      },
    },
  ];

  test.each(rejects)('rejects before the backup: $name', ({ message, build }) => {
    const { db, h, files, groups, decisions } = build();
    const spy = spyBackup();
    const before = count(db, 'SELECT COUNT(*) AS n FROM transactions');
    expect(() => commitStatements(db, h, spy.backup, { files, accounts: {}, decisions, groups })).toThrow(new UnresolvedConflictsError(message));
    expect(spy.calls()).toBe(0);
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(before);
  });
});
