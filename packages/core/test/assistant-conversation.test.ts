import { expect, test } from 'vitest';
import { Conversation, type AssistantConnector, type ConnectorStatus } from '../src/assistant/conversation';
import { TOOLS } from '../src/assistant/tools';
import { grantConsent, writeObscure, writeScope } from '../src/assistant/scope';
import { addMemory, MEMORY_LIMIT, readMemory } from '../src/assistant/memory';
import { loadBalanceCase, type BalanceCase } from '../src/assistant/balanceCase';
import type { AttachedRow, DataScope } from '../src/assistant/types';
import { MosaixError } from '../src/errors';
import { createAccount } from '../src/ledger/accounts';
import { createCategory } from '../src/ledger/categories';
import { createTransaction } from '../src/ledger/transactions';
import { createBankAccount } from '../src/balances';
import { book, freshDb as balanceFreshDb, stand } from './balance-helpers';
import { freshDb } from './statement-helpers';

const TODAY = new Date('2031-05-06T10:00:00Z');

class FakeConnector implements AssistantConnector {
  readonly kind = 'fake';
  state: ConnectorStatus['state'] = 'ready';
  readonly delivered: { id: string; text: string; transactionCount: number }[] = [];
  readonly cancelled: string[] = [];

  status(): ConnectorStatus {
    return { state: this.state, name: 'Testanschluss' };
  }
  deliver(message: { id: string; text: string; transactionCount: number }): void {
    this.delivered.push(message);
  }
  cancel(messageId: string): void {
    this.cancelled.push(messageId);
  }
}

const KEY_A = 'DE89370400440532013000|a|0';
const KEY_B = 'DE89370400440532013000|b|1';

const row = (over: Partial<AttachedRow> = {}): AttachedRow => ({
  key: KEY_A, counterparty: 'MARK-PARTY', operation: 'MARK-OP', purpose: 'MARK-PURPOSE',
  cents: -98765, date: '2031-07-09', accountName: 'MARK-ACCOUNT', mergedText: false, ...over,
});

const scope = (over: Partial<DataScope> = {}): DataScope => ({
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
  examples: false,
  examplesMonths: 12,
  rows: 'uncategorised',
  replaceRules: false,
  memory: true,
  ...over,
});

function setup() {
  const db = freshDb();
  const connector = new FakeConnector();
  grantConsent(db, connector.kind);
  const conv = new Conversation(db);
  expect(conv.connect(connector)).toBe(true);
  return { db, connector, conv };
}

const categoryId = (db: ReturnType<typeof freshDb>, name: string): number =>
  createCategory(db, { name, parentId: null }).id;

// Liefert den Fehlercode eines Aufrufs, oder null ohne Fehler.
const codeOf = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof MosaixError ? err.code : 'other';
  }
};

test('nothing leaves before a message is sent', () => {
  const { conv } = setup();
  expect(conv.callTool('x', 'get_open_transactions', {})).toEqual({ ok: false, error: 'no_message' });
});

test('sending needs consent for this connector', () => {
  const db = freshDb();
  const connector = new FakeConnector();
  const conv = new Conversation(db);
  conv.connect(connector);
  expect(codeOf(() => conv.send('Frage', [row()]))).toBe('assistant_unavailable');
  expect(connector.delivered).toHaveLength(0);
  expect(conv.busy).toBe(false);
});

test('a message without rows needs only the message level, rows need the rows level', () => {
  const db = freshDb();
  const connector = new FakeConnector();
  const conv = new Conversation(db);
  grantConsent(db, connector.kind, 'message');
  conv.connect(connector);
  expect(codeOf(() => conv.send('Frage', [row()]))).toBe('assistant_unavailable');
  expect(codeOf(() => conv.send('Frage', []))).toBeNull();
});

test('the log holds exactly what was handed out', () => {
  const { conv } = setup();
  const id = conv.send('Frage', [row()]);
  const result = conv.callTool(id, 'get_open_transactions', {});
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const sent = conv.entries.find((e) => e.type === 'sent');
  expect(sent?.type === 'sent' && sent.payload).toBe(result.payload);
});

test('every registered tool respects the scope', () => {
  const { db, conv } = setup();
  writeScope(db, scope({ fields: { counterparty: true, purpose: false, direction: false, amount: false, date: false, account: false } }));
  const cat = categoryId(db, 'Testkategorie');
  for (const tool of TOOLS) {
    const id = conv.send('Frage', [row()]);
    const input = tool.name === 'get_open_transactions' ? {} : { suggestions: [{ ref: 'u1', categoryId: cat }] };
    const result = conv.callTool(id, tool.name, input);
    const json = JSON.stringify(result);
    for (const marker of ['MARK-PURPOSE', 'MARK-OP', 'MARK-ACCOUNT', '987.65', '2031-07-09', 'DE89']) {
      expect(json.includes(marker), `${tool.name} ${marker}`).toBe(false);
    }
    conv.reply(id, 'ok');
  }
});

test('narrowing the scope works while the agent is busy', () => {
  const { db, conv } = setup();
  const id = conv.send('Frage', [row()]);
  writeScope(db, scope({ fields: { counterparty: true, purpose: false, direction: true, amount: false, date: false, account: false } }));
  const result = conv.callTool(id, 'get_open_transactions', {});
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.payload).not.toContain('MARK-PURPOSE');
});

test('no released field while rows are attached gives no_fields', () => {
  const { db, conv } = setup();
  const id = conv.send('Frage', [row()]);
  writeScope(db, scope({ fields: { counterparty: false, purpose: false, direction: false, amount: false, date: false, account: false }, examples: true }));
  expect(conv.callTool(id, 'get_open_transactions', {})).toEqual({ ok: false, error: 'no_fields' });
});

// Buchstabenfolge je Zahl, damit die Texte nach dem Normalisieren verschieden bleiben.
const letters = (n: number): string => [...n.toString(26)].map((c) => 'abcdefghijklmnopqrstuvwxyz'[parseInt(c, 26)]).join('');

test('examples are masked, limited to 30 and off by default', () => {
  const { db, conv } = setup();
  const account = createAccount(db, 'Testkonto').id;
  const cat = categoryId(db, 'Testkategorie');
  for (let i = 0; i < 35; i++) {
    createTransaction(db, {
      date: '2031-01-05', accountId: account, text: i === 0 ? 'Überweisung DE89370400440532013000' : `Testladen ${letters(i)}`,
      lines: [{ categoryId: cat, amountCents: -1000 }],
    });
  }

  const off = conv.send('Frage', [row()]);
  const offPayload = JSON.parse((conv.callTool(off, 'get_open_transactions', {}) as { payload: string }).payload);
  expect(offPayload).not.toHaveProperty('examples');
  conv.reply(off, 'ok');

  writeScope(db, scope({ examples: true, examplesMonths: null }));
  const on = conv.send('Frage', [row()]);
  const onPayload = JSON.parse((conv.callTool(on, 'get_open_transactions', {}) as { payload: string }).payload);
  expect(onPayload.examples).toHaveLength(30);
  expect(JSON.stringify(onPayload.examples)).not.toContain('DE89');
});

test('suggestions are checked one by one', () => {
  const { db, conv } = setup();
  const valid = categoryId(db, 'Testkategorie');
  const id = conv.send('Frage', [row({ key: KEY_A }), row({ key: KEY_B })]);
  const result = conv.callTool(id, 'suggest_bookings', {
    suggestions: [
      { ref: 'u1', categoryId: valid },
      { ref: 'u99', categoryId: valid },
      { ref: 'u2', categoryId: 999999 },
    ],
  });
  expect(result).toEqual({
    ok: true,
    payload: JSON.stringify({
      results: [
        { ref: 'u1', accepted: true },
        { ref: 'u99', accepted: false, reason: 'unknown_ref' },
        { ref: 'u2', accepted: false, reason: 'unknown_category' },
      ],
    }),
  });
  expect([...conv.suggestions()]).toEqual([[KEY_A, { categoryId: valid }]]);
});

test('the last suggestion for a row wins and discard restores the state before', () => {
  const { db, conv } = setup();
  const a = categoryId(db, 'Testa');
  const b = categoryId(db, 'Testb');
  const c = categoryId(db, 'Testc');

  const m1 = conv.send('eins', [row()]);
  conv.callTool(m1, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });
  conv.reply(m1, 'ok');

  const m2 = conv.send('zwei', [row()]);
  conv.callTool(m2, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: b }] });
  conv.callTool(m2, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: c }] });
  conv.reply(m2, 'ok');
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: c });

  conv.discard(m2);
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: a });
  const reply = conv.entries.find((e) => e.type === 'reply' && e.messageId === m2);
  expect(reply?.type === 'reply' && reply.discarded).toBe(true);
});

test('a message that sets a row twice restores the value from before the message', () => {
  const { db, conv } = setup();
  const before = categoryId(db, 'Testvorher');
  const a = categoryId(db, 'Testa');
  const b = categoryId(db, 'Testb');

  const m0 = conv.send('davor', [row()]);
  conv.callTool(m0, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: before }] });
  conv.reply(m0, 'ok');

  const m1 = conv.send('zwei Mal', [row()]);
  conv.callTool(m1, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });
  conv.callTool(m1, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: b }] });
  conv.reply(m1, 'ok');

  conv.discard(m1);
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: before });
});

test('discard keeps a later change', () => {
  const { db, conv } = setup();
  const a = categoryId(db, 'Testa');
  const b = categoryId(db, 'Testb');

  const m1 = conv.send('eins', [row()]);
  conv.callTool(m1, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });
  conv.reply(m1, 'ok');

  const m2 = conv.send('zwei', [row()]);
  conv.callTool(m2, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: b }] });
  conv.reply(m2, 'ok');

  conv.discard(m1);
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: b });
});

test('discarding an older message forgets its change for the newer discard', () => {
  const { db, conv } = setup();
  const a = categoryId(db, 'Testa');
  const b = categoryId(db, 'Testb');

  const m1 = conv.send('eins', [row()]);
  conv.callTool(m1, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });
  conv.reply(m1, 'ok');

  const m2 = conv.send('zwei', [row()]);
  conv.callTool(m2, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: b }] });
  conv.reply(m2, 'ok');

  conv.discard(m1);
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: b });

  conv.discard(m2);
  expect(conv.suggestions().get(KEY_A)).toBeUndefined();
});

test('cancel rejects late calls and keeps earlier suggestions', () => {
  const { db, connector, conv } = setup();
  const a = categoryId(db, 'Testa');
  const id = conv.send('Frage', [row()]);
  conv.callTool(id, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });

  conv.cancel();
  expect(conv.busy).toBe(false);
  expect(conv.callTool(id, 'get_open_transactions', {})).toEqual({ ok: false, error: 'no_message' });
  expect(conv.callTool(id, 'suggest_bookings', { suggestions: [] })).toEqual({ ok: false, error: 'no_message' });
  expect(conv.reply(id, 'spät')).toBe(false);
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: a });
  expect(connector.cancelled).toEqual([id]);
  expect(conv.entries.some((e) => e.type === 'cancelled' && e.messageId === id)).toBe(true);
});

test('a second connector is refused', () => {
  const { conv } = setup();
  expect(conv.connect(new FakeConnector())).toBe(false);
});

test('disconnect ends the running message', () => {
  const { connector, conv } = setup();
  const id = conv.send('Frage', [row()]);
  conv.disconnect(connector);
  expect(conv.busy).toBe(false);
  expect(connector.cancelled).toEqual([id]);
  expect(conv.entries.some((e) => e.type === 'cancelled' && e.messageId === id)).toBe(true);
  expect(conv.connect(new FakeConnector())).toBe(true);
});

test('close forgets everything', () => {
  const { db, conv } = setup();
  const a = categoryId(db, 'Testa');
  const id = conv.send('Frage', [row()]);
  conv.callTool(id, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });
  conv.reply(id, 'ok');

  conv.close();
  expect(conv.entries).toHaveLength(0);
  expect(conv.suggestions().size).toBe(0);
  expect(conv.busy).toBe(false);
  expect(conv.callTool(id, 'get_open_transactions', {})).toEqual({ ok: false, error: 'no_message' });
  expect(conv.connect(new FakeConnector())).toBe(false);
});

test('invalid input never throws', () => {
  const { conv } = setup();
  const id = conv.send('Frage', [row()]);
  const bad: unknown[] = [null, {}, { suggestions: 'x' }, { suggestions: [{ ref: 1 }] }];
  for (const input of bad) {
    expect(conv.callTool(id, 'suggest_bookings', input), JSON.stringify(input)).toEqual({ ok: false, error: 'invalid_input' });
  }
});

test('unknown tool names are refused', () => {
  const { conv } = setup();
  const id = conv.send('Frage', [row()]);
  expect(conv.callTool(id, 'delete_everything', {})).toEqual({ ok: false, error: 'unknown_tool' });
});

test('send refuses an empty text and a second message', () => {
  const { conv } = setup();
  expect(codeOf(() => conv.send('   ', []))).toBe('assistant_unavailable');
  conv.send('Frage', []);
  expect(codeOf(() => conv.send('Noch eine', []))).toBe('assistant_unavailable');
});

test('releaseRows forgets suggestions and keeps the log', () => {
  const { db, conv } = setup();
  writeScope(db, scope());
  const cat = categoryId(db, 'Freigabe');
  const id = conv.send('Frage', [row()]);
  conv.callTool(id, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: cat }] });
  conv.reply(id, 'ok');
  const before = conv.entries.length;
  expect(conv.suggestions().size).toBe(1);

  conv.releaseRows();

  expect(conv.suggestions().size).toBe(0);
  expect(conv.entries.length).toBe(before);
  expect(conv.canDiscard(id)).toBe(false);
  const reply = conv.entries.find((e) => e.type === 'reply');
  expect(reply?.type === 'reply' && reply.discarded).toBe(false);
});

test('releaseRows ends a message with rows but not one without', () => {
  const { conv } = setup();
  const withRows = conv.send('Frage', [row()]);
  conv.releaseRows();
  expect(conv.busy).toBe(false);
  const last = conv.entries.at(-1);
  expect(last).toEqual({ type: 'cancelled', messageId: withRows });

  const { conv: other } = setup();
  other.send('Frage ohne Anhang', []);
  other.releaseRows();
  expect(other.busy).toBe(true);
});

test('canDiscard is true after a suggestion and false after discard or for unknown ids', () => {
  const { db, conv } = setup();
  writeScope(db, scope());
  const cat = categoryId(db, 'Verwerfen');
  const id = conv.send('Frage', [row()]);
  expect(conv.canDiscard(id)).toBe(false);
  conv.callTool(id, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: cat }] });
  expect(conv.canDiscard(id)).toBe(true);
  conv.reply(id, 'ok');
  conv.discard(id);
  expect(conv.canDiscard(id)).toBe(false);
  expect(conv.canDiscard('unbekannt')).toBe(false);
});

test('a later call with only a text keeps the category, discard restores both fields', () => {
  const { db, conv } = setup();
  const a = categoryId(db, 'Testa');
  const b = categoryId(db, 'Testb');

  const m1 = conv.send('eins', [row()]);
  conv.callTool(m1, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });
  conv.callTool(m1, 'suggest_bookings', { suggestions: [{ ref: 'u1', text: 'Testalt' }] });
  conv.reply(m1, 'ok');
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: a, text: 'Testalt' });
  expect(conv.entries.at(-1)).toMatchObject({ suggestionCount: 1 });

  const m2 = conv.send('zwei', [row()]);
  conv.callTool(m2, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: b, text: 'Testneu' }] });
  conv.reply(m2, 'ok');

  conv.discard(m2);
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: a, text: 'Testalt' });
});

test('clear while busy empties the chat and keeps the suggestions', () => {
  const { db, connector, conv } = setup();
  const a = categoryId(db, 'Testa');
  const id = conv.send('Frage', [row()]);
  conv.callTool(id, 'suggest_bookings', { suggestions: [{ ref: 'u1', categoryId: a }] });

  conv.clear();
  expect(conv.entries).toEqual([]);
  expect(conv.busy).toBe(false);
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId: a });
  expect(conv.canDiscard(id)).toBe(false);
  expect(conv.reply(id, 'spät')).toBe(false);
  expect(connector.cancelled).toEqual([id]);
  expect(conv.send('neu', [])).not.toBe(id);
});

test('memory off: remember, recall and forget give memory_off and the notes stay', () => {
  const { db, conv } = setup();
  const kept = addMemory(db, 'Testnotiz', TODAY);
  if (typeof kept === 'string') throw new Error('Testnotiz nicht gespeichert');
  writeScope(db, scope({ memory: false }));
  const id = conv.send('Frage', []);
  expect(conv.callTool(id, 'remember', { text: 'Neu' })).toEqual({ ok: false, error: 'memory_off' });
  expect(conv.callTool(id, 'recall', {})).toEqual({ ok: false, error: 'memory_off' });
  expect(conv.callTool(id, 'forget', { id: kept.id })).toEqual({ ok: false, error: 'memory_off' });
  expect(readMemory(db)).toEqual([kept]);
  db.close();
});

test('memory tools without a running message give no_message', () => {
  const { db, conv } = setup();
  addMemory(db, 'Testnotiz', TODAY);
  expect(conv.callTool('x', 'remember', { text: 'Neu' })).toEqual({ ok: false, error: 'no_message' });
  expect(conv.callTool('x', 'recall', {})).toEqual({ ok: false, error: 'no_message' });
  expect(conv.callTool('x', 'forget', { id: 1 })).toEqual({ ok: false, error: 'no_message' });
});

test('remember saves a note, logs the answer and a remembered entry', () => {
  const { db, conv } = setup();
  const id = conv.send('Frage', []);
  const result = conv.callTool(id, 'remember', { text: 'Sportverein immer unter Freizeit > Sport' });
  expect(result.ok).toBe(true);
  expect(readMemory(db)).toHaveLength(1);
  const sent = conv.entries.find((e) => e.type === 'sent');
  expect(sent?.type === 'sent' && sent.tool).toBe('remember');
  const remembered = conv.entries.find((e) => e.type === 'remembered');
  expect(remembered).toEqual({ type: 'remembered', noteId: 1, text: 'Sportverein immer unter Freizeit > Sport' });
  db.close();
});

test('remember refuses a full list and invalid text, recall lists the notes, forget removes one', () => {
  const { db, conv } = setup();
  const id = conv.send('Frage', []);
  expect(conv.callTool(id, 'remember', { text: '   ' })).toEqual({ ok: false, error: 'invalid_input' });
  expect(conv.callTool(id, 'remember', { text: 'x', extra: 1 })).toEqual({ ok: false, error: 'invalid_input' });
  for (let i = 0; i < MEMORY_LIMIT; i += 1) addMemory(db, `Notiz ${i}`, TODAY);
  expect(conv.callTool(id, 'remember', { text: 'Zu viel' })).toEqual({ ok: false, error: 'memory_full' });

  const listed = conv.callTool(id, 'recall', {});
  expect(listed.ok && JSON.parse(listed.payload).notes).toHaveLength(MEMORY_LIMIT);
  expect(conv.callTool(id, 'forget', { id: 1 })).toMatchObject({ ok: true });
  expect(readMemory(db)).toHaveLength(MEMORY_LIMIT - 1);
  expect(conv.callTool(id, 'forget', { id: 9999 })).toMatchObject({ ok: true });
  expect(readMemory(db)).toHaveLength(MEMORY_LIMIT - 1);
  db.close();
});

test('clear empties the chat and keeps the notes', () => {
  const { db, conv } = setup();
  const id = conv.send('Frage', []);
  conv.callTool(id, 'remember', { text: 'Bleibt' });
  conv.clear();
  expect(conv.entries).toHaveLength(0);
  expect(readMemory(db).map((note) => note.text)).toEqual(['Bleibt']);
  db.close();
});

// Buch mit einer Buchung „Testmarkt“ über −50,00 im Juni und einem Stand, der die Differenz +50,00 ergibt.
const caseBook = () => {
  const db = balanceFreshDb();
  const giro = createBankAccount(db, { name: 'Giro', accountId: 1 }).id;
  book(db, '2026-06-10', 1, -5000);
  db.prepare('UPDATE transactions SET text = ? WHERE id = (SELECT MAX(id) FROM transactions)').run('Testmarkt');
  stand(db, giro, '2026-06', 0);
  return db;
};

const caseOf = (db: ReturnType<typeof caseBook>): BalanceCase => loadBalanceCase(db, { month: '2026-06', accountId: null, from: '2026-06' });

function caseSetup() {
  const db = caseBook();
  grantConsent(db, 'fake', 'balances');
  const connector = new FakeConnector();
  const conv = new Conversation(db);
  expect(conv.connect(connector)).toBe(true);
  return { db, connector, conv, c: caseOf(db) };
}

// Differenz aus get_balance_case, so wie das Sprachmodell sie liest.
const differenceOf = (conv: Conversation, id: string): string => {
  const result = conv.callTool(id, 'get_balance_case', {});
  if (!result.ok) throw new Error(result.error);
  return JSON.parse(result.payload).difference;
};

test('send mit Fall ohne Zustimmung wirft, das Protokoll bleibt leer', () => {
  const db = caseBook();
  grantConsent(db, 'fake');
  const connector = new FakeConnector();
  const conv = new Conversation(db);
  conv.connect(connector);
  expect(codeOf(() => conv.send('Frage', [], caseOf(db)))).toBe('assistant_unavailable');
  expect(conv.entries).toHaveLength(0);
  expect(connector.delivered).toHaveLength(0);
});

test('send mit Fall und Umsätzen zugleich wirft', () => {
  const db = caseBook();
  grantConsent(db, 'fake', 'balances');
  grantConsent(db, 'fake', 'rows');
  writeScope(db, scope());
  const conv = new Conversation(db);
  conv.connect(new FakeConnector());
  expect(codeOf(() => conv.send('Frage', [row()], caseOf(db)))).toBe('assistant_unavailable');
});

test('Fall, dann recall, remember und forget: names_locked ohne Protokoll; get_open_transactions ohne examples und memory', () => {
  const db = caseBook();
  grantConsent(db, 'fake', 'balances');
  const kept = addMemory(db, 'Testnotiz', TODAY);
  if (typeof kept === 'string') throw new Error('Testnotiz nicht gespeichert');
  const cat = categoryId(db, 'Testkategorie');
  createTransaction(db, {
    date: '2026-01-05', accountId: 1, text: 'Testladen', lines: [{ categoryId: cat, amountCents: -1000 }],
  });
  writeScope(db, scope({ examples: true, examplesMonths: null }));
  const connector = new FakeConnector();
  const conv = new Conversation(db);
  conv.connect(connector);

  const id = conv.send('Frage', [], caseOf(db));
  expect(conv.callTool(id, 'recall', {})).toEqual({ ok: false, error: 'names_locked' });
  expect(conv.callTool(id, 'remember', { text: 'Neu' })).toEqual({ ok: false, error: 'names_locked' });
  expect(conv.callTool(id, 'forget', { id: kept.id })).toEqual({ ok: false, error: 'names_locked' });
  expect(conv.entries.some((e) => e.type === 'sent')).toBe(false);

  const listed = conv.callTool(id, 'get_open_transactions', {});
  expect(listed.ok && JSON.parse(listed.payload)).toEqual({ transactions: [], categories: [] });
  db.close();
});

test('Nachricht mit bekanntem Namen: deliver erhält das Kürzel, der Eintrag trägt text und sentText', () => {
  const { conv, connector, c } = caseSetup();
  const id = conv.send('Was ist mit Testmarkt?', [], c);
  expect(connector.delivered[0]).toEqual({ id, text: 'Was ist mit [Name 1]?', transactionCount: 0, balanceCase: true });
  expect(conv.entries[0]).toEqual({ type: 'user', id, text: 'Was ist mit Testmarkt?', sentText: 'Was ist mit [Name 1]?' });
});

test('Folgenachricht ohne Fall: der Name wird weiter ersetzt', () => {
  const { conv, connector, c } = caseSetup();
  const first = conv.send('Frage', [], c);
  conv.reply(first, 'ok');
  conv.send('Und Testmarkt?', []);
  expect(connector.delivered[1]?.text).toBe('Und [Name 1]?');
  expect(connector.delivered[1]).not.toHaveProperty('balanceCase');
});

test('reply mit Kürzel: values hat Datum, Betrag und Name, der Text bleibt roh', () => {
  const { conv, c } = caseSetup();
  const id = conv.send('Frage', [], c);
  conv.reply(id, '[b1] ist doppelt');
  expect(conv.entries.at(-1)).toEqual({
    type: 'reply',
    messageId: id,
    text: '[b1] ist doppelt',
    suggestionCount: 0,
    discarded: false,
    values: { '[b1]': { type: 'booking', date: '2026-06-10', cents: -5000, name: 'Testmarkt' } },
  });
});

test('Schalter nach dem ersten Fall umgelegt: der zweite Fall behält die Betragsart, nach clear(true) gilt der neue Wert', () => {
  const db = caseBook();
  grantConsent(db, 'fake', 'balances');
  writeObscure(db, false);
  const conv = new Conversation(db);
  conv.connect(new FakeConnector());

  const first = conv.send('Frage', [], caseOf(db));
  expect(conv.names.obscured).toBe(false);
  expect(differenceOf(conv, first)).toBe('50.00');
  conv.reply(first, 'ok');

  writeObscure(db, true);
  const second = conv.send('Frage', [], caseOf(db));
  expect(conv.names.obscured).toBe(false);
  expect(differenceOf(conv, second)).toBe('50.00');
  conv.reply(second, 'ok');

  conv.clear(true);
  const third = conv.send('Frage', [], caseOf(db));
  expect(conv.names.obscured).toBe(true);
  expect(differenceOf(conv, third)).not.toBe('50.00');
  db.close();
});

test('get_balance_case liefert Kürzel, keinen Namen und keine Id', () => {
  const { conv, c } = caseSetup();
  const id = conv.send('Frage', [], c);
  const result = conv.callTool(id, 'get_balance_case', {});
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.payload).not.toContain('Testmarkt');
  expect(result.payload).toContain('Name 1');
  expect(conv.entries.find((e) => e.type === 'sent')).toEqual({ type: 'sent', messageId: id, tool: 'get_balance_case', payload: result.payload });
});

test('ohne Fall liefern get_balance_case und suggest_balance_fix no_case', () => {
  const { conv } = setup();
  const id = conv.send('Frage', [row()]);
  expect(conv.callTool(id, 'get_balance_case', {})).toEqual({ ok: false, error: 'no_case' });
  expect(conv.callTool(id, 'suggest_balance_fix', { fixes: [] })).toEqual({ ok: false, error: 'no_case' });
});

test('jeder angenommene Vorschlag wird ein Eintrag mit eigener Id', () => {
  const { conv, c } = caseSetup();
  const id = conv.send('Frage', [], c);
  conv.callTool(id, 'suggest_balance_fix', {
    fixes: [
      { kind: 'edit', field: 'amount', refs: ['b1'], reason: 'Betrag falsch' },
      { kind: 'edit', field: 'date', refs: ['b1'] },
    ],
  });
  expect(conv.entries.filter((e) => e.type === 'fix').map((e) => (e.type === 'fix' ? e.id : null))).toEqual(['f1', 'f2']);
});

test('namesSent wird mit einer Ausgabe mit Umsatz wahr, clear(true) setzt es zurück', () => {
  const { db, conv } = setup();
  writeScope(db, scope());
  expect(conv.namesSent).toBe(false);
  const id = conv.send('Frage', [row()]);
  conv.callTool(id, 'get_open_transactions', {});
  expect(conv.namesSent).toBe(true);
  conv.reply(id, 'ok');
  conv.clear(true);
  expect(conv.namesSent).toBe(false);
});
