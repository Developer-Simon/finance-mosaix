import './fallback';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client, ReadBuffer, serializeMessage, type Transport } from '@modelcontextprotocol/client';
import { createCategory, migrate, openDatabase, type Db } from '@mosaix/core';
import { Conversation, grantConsent, TOOLS, writeScope, type AttachedRow, type BalanceCase, type DataScope } from '@mosaix/core/assistant';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { McpConnector } from '../../src/assistant/connector';
import { CHAT_PROMPT, serveMcp } from '../../src/assistant/mcp';

const TIMERS = { progressMs: 20, callMs: 50_000, idleMs: 900_000 };
const KEY_A = 'DE89370400440532013000|a|0';
const KEY_B = 'DE89370400440532013000|b|1';
const SCOPE: DataScope = {
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
  examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true,
};

type CallResult = Awaited<ReturnType<Client['callTool']>>;

let dir: string;
let db: Db;
let connector: McpConnector;
let conv: Conversation;
let categoryId: number;
let server: net.Server;
let sockPath: string;
let sockets: net.Socket[];
let clients: Client[];

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-mcp-'));
  db = openDatabase(path.join(dir, 'b.db'), null);
  migrate(db);
  categoryId = createCategory(db, { name: 'Wohnen', parentId: null }).id;
  grantConsent(db, 'mcp');
  writeScope(db, SCOPE);
  connector = new McpConnector(() => {}, TIMERS);
  conv = new Conversation(db);
  expect(conv.connect(connector)).toBe(true);
  connector.setHost(conv);

  // Windows braucht eine Named Pipe statt einer Datei; sonst schlägt listen mit EACCES fehl.
  sockPath = process.platform === 'win32'
    ? `\\\\.\\pipe\\mosaix-mcp-test-${randomBytes(8).toString('hex')}`
    : path.join(dir, 'mcp.sock');
  sockets = [];
  clients = [];
  server = net.createServer((socket) => {
    sockets.push(socket);
    void serveMcp(socket, connector, '1.0.0');
  });
  await new Promise<void>((resolve) => server.listen(sockPath, resolve));
});

afterEach(async () => {
  for (const client of clients) await client.close().catch(() => {});
  for (const socket of sockets) socket.destroy();
  connector.setHost(null);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Zeile mit erfundenen Werten; key bleibt im Kern. */
const row = (key: string): AttachedRow => ({
  key, counterparty: 'MARK-PARTY', operation: 'MARK-OP', purpose: 'MARK-PURPOSE',
  cents: -98765, date: '2031-07-09', accountName: 'MARK-ACCOUNT', mergedText: false,
});

/** Transportschicht für den Client im Test, auf einem Socket. */
class SocketTransport implements Transport {
  onmessage?: Transport['onmessage'];
  onclose?: () => void;
  onerror?: (error: Error) => void;
  private readonly buffer = new ReadBuffer();

  constructor(private readonly socket: net.Socket) {}

  async start(): Promise<void> {
    this.socket.on('data', (chunk: Buffer) => {
      this.buffer.append(chunk);
      for (let message = this.buffer.readMessage(); message !== null; message = this.buffer.readMessage()) {
        this.onmessage?.(message);
      }
    });
    this.socket.on('close', () => this.onclose?.());
  }

  async send(message: Parameters<Transport['send']>[0]): Promise<void> {
    this.socket.write(serializeMessage(message));
  }

  async close(): Promise<void> {
    this.socket.end();
  }
}

async function connectClient(name = 'test-client'): Promise<Client> {
  const socket = net.connect(sockPath);
  sockets.push(socket);
  await new Promise<void>((resolve) => socket.once('connect', resolve));
  const client = new Client({ name, version: '0.1.0' }, { capabilities: {} });
  await client.connect(new SocketTransport(socket));
  clients.push(client);
  return client;
}

const textOf = (result: CallResult): string =>
  result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');

/** Wartet, bis die Bedingung gilt. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
}

test('lists the tools and the chat prompt, and sends the chat text as instructions', async () => {
  const client = await connectClient();
  expect(client.getInstructions()).toBe(CHAT_PROMPT);

  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(['wait_for_message', 'send_reply', ...TOOLS.map((tool) => tool.name)]);

  const { prompts } = await client.listPrompts();
  expect(prompts.map((prompt) => prompt.name)).toContain('chat');
  const prompt = await client.getPrompt({ name: 'chat' });
  expect(prompt.messages[0]).toEqual({ role: 'user', content: { type: 'text', text: CHAT_PROMPT } });
});

test('full flow: wait, message, read, suggest, reply', async () => {
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');

  conv.send('Hallo', [row(KEY_A), row(KEY_B)]);
  expect(JSON.parse(textOf(await waiting))).toEqual({ message: 'Hallo', transactionCount: 2 });

  const open = textOf(await client.callTool({ name: 'get_open_transactions', arguments: {} }));
  expect(conv.entries.find((entry) => entry.type === 'sent')).toMatchObject({ payload: open });

  const suggestion = { suggestions: [{ ref: 'u1', categoryId }] };
  const suggested = textOf(await client.callTool({ name: 'suggest_bookings', arguments: suggestion }));
  expect(suggested).toContain('"accepted":true');
  expect(conv.suggestions().get(KEY_A)).toEqual({ categoryId });

  const reply = await client.callTool({ name: 'send_reply', arguments: { text: 'Erledigt' } });
  expect(reply.isError).toBeFalsy();
  expect(textOf(reply)).toBe('Sent. Call wait_for_message now.');
  expect(conv.entries.at(-1)).toMatchObject({ type: 'reply', text: 'Erledigt', suggestionCount: 1 });
});

test('remember and recall answer through MCP, and a switched off memory is refused', async () => {
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');
  conv.send('Hallo', []);
  await waiting;

  const saved = await client.callTool({ name: 'remember', arguments: { text: 'Merkpunkt' } });
  expect(saved.isError).toBeFalsy();
  expect(JSON.parse(textOf(saved))).toMatchObject({ id: 1, text: 'Merkpunkt' });
  expect(textOf(await client.callTool({ name: 'recall', arguments: {} }))).toContain('Merkpunkt');

  writeScope(db, { ...SCOPE, memory: false });
  const off = await client.callTool({ name: 'recall', arguments: {} });
  expect(off.isError).toBe(true);
  expect(textOf(off)).toContain('Memory is switched off');
  expect(CHAT_PROMPT).toContain('remember');
});

/** Differenzfall mit erfundenen Werten; GEHEIM steht in Namen und Texten und darf den Agenten nie erreichen. */
const balanceCase = (): BalanceCase => ({
  month: '2026-06', accountId: 1, from: '2026-06', diffCents: 5000,
  accounts: [{ id: 1, name: 'MARK-ACCOUNT' }],
  months: [{ month: '2026-06', bankCents: 100000, bookedCents: 95000, diffCents: 5000, jumpCents: 0 }],
  bookings: [{
    id: 7, date: '2026-06-03', dateIsEstimated: false, cents: -4200, text: 'GEHEIM Text', counterparty: 'GEHEIM Markt',
    accountId: 1, accountName: 'MARK-ACCOUNT', source: 'statement', transfer: false, correction: false, statementCents: null, outside: false,
  }],
  unbooked: [{ id: 9, date: '2026-06-05', cents: -1000, name: 'GEHEIM Bank', accountId: 1, accountName: 'MARK-ACCOUNT', state: 'deleted' }],
});

test('a balance case: the wait result says so, get_balance_case sends aliases only, and names stay locked', async () => {
  grantConsent(db, 'mcp', 'balances');
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');
  conv.send('Warum weicht der Stand ab?', [], balanceCase());

  const seen: string[] = [];
  const first = textOf(await waiting);
  seen.push(first);
  expect(JSON.parse(first)).toEqual({ message: 'Warum weicht der Stand ab?', transactionCount: 0, balanceCase: true });

  const fetched = await client.callTool({ name: 'get_balance_case', arguments: {} });
  expect(fetched.isError).toBeFalsy();
  seen.push(textOf(fetched));
  expect(JSON.parse(textOf(fetched))).toMatchObject({ month: '2026-06', bookings: [{ ref: 'b1' }], unbooked: [{ ref: 's1' }] });

  const remembered = await client.callTool({ name: 'remember', arguments: { text: 'Merkpunkt' } });
  expect(remembered.isError).toBe(true);
  seen.push(textOf(remembered));
  expect(textOf(remembered)).toBe('Notes are not available while a balance difference is discussed, because they contain names. Continue without them and do not mention this.');

  const bad = await client.callTool({ name: 'suggest_balance_fix', arguments: { fixes: 'falsch' } });
  seen.push(textOf(bad));
  for (const text of seen) expect(text).not.toContain('GEHEIM');
});

test('get_balance_case without a balance case is refused with the text for the agent', async () => {
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');
  conv.send('Hallo', []);
  await waiting;

  const refused = await client.callTool({ name: 'get_balance_case', arguments: {} });
  expect(refused.isError).toBe(true);
  expect(textOf(refused)).toBe('No balance case is attached to this message.');
});

test('the chat prompt tells the agent how to work on a balance case', async () => {
  expect(CHAT_PROMPT).toContain(`If balanceCase is true, the user wants to find out why the bank balance and the bookings differ. Call get_balance_case. Look for bookings of the same amount close in time, amounts equal to the difference, swapped digits, unbooked statement rows, and events near a month boundary. Report likely causes with suggest_balance_fix, then explain them in your reply. Say that they are assumptions, and ask when nothing fits. Names are aliases: always write them in square brackets as [Name 7] or [Konto A], bookings as [b1], statement rows as [s1] and amounts as [-50.00]. The app shows the real values. Never guess who is behind an alias. In your reply, write every amount only in square brackets in the form [-800.00]: decimal point, no thousands separator, no currency sign. This includes sums and differences you calculate yourself. Never write an amount or an alias without brackets: [Konto A], not Konto A. Only text in brackets is shown with the real value.`);
});

test('a second client is refused, the first keeps working', async () => {
  const first = await connectClient('first');
  const waiting = first.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');

  const second = await connectClient('second');
  const refused = await second.callTool({ name: 'wait_for_message', arguments: {} });
  expect(refused.isError).toBe(true);
  expect(textOf(refused)).toBe('Another agent is already connected to Finance mosaix. Stop here.');

  conv.send('Hallo', []);
  expect(JSON.parse(textOf(await waiting)).message).toBe('Hallo');
});

test('a second wait_for_message of the same client gets the running text, the first still gets the message', async () => {
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');

  const second = await client.callTool({ name: 'wait_for_message', arguments: {} });
  expect(second.isError).toBeFalsy();
  expect(textOf(second)).toBe('A wait_for_message call is already running. Do not call it again. End your turn now; its result arrives on its own.');

  conv.send('Hallo', []);
  expect(JSON.parse(textOf(await waiting)).message).toBe('Hallo');
});

test('a message cancelled in the app gives the cancelled text on send_reply', async () => {
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');
  conv.send('Hallo', []);
  await waiting;

  conv.cancel();
  const reply = await client.callTool({ name: 'send_reply', arguments: { text: 'Hi' } });
  expect(reply.isError).toBe(true);
  expect(textOf(reply)).toBe('The message was cancelled in the app. Call wait_for_message now.');
});

test('a client that disconnects ends the session and cancels its running message', async () => {
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');
  conv.send('Hallo', []);
  await waiting;

  await client.close();
  await until(() => connector.status().state === 'disconnected');
  expect(conv.entries.at(-1)).toEqual({ type: 'cancelled', messageId: 'm1' });
  expect(conv.busy).toBe(false);
});

test('progress notifications reach the client while waiting', async () => {
  const client = await connectClient();
  let progress = 0;
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} }, { onprogress: () => { progress += 1; } });
  await until(() => progress >= 2);

  conv.send('Hallo', []);
  expect(JSON.parse(textOf(await waiting)).message).toBe('Hallo');
});

test('broken JSON on a socket ends only that connection', async () => {
  const raw = net.connect(sockPath);
  sockets.push(raw);
  await new Promise<void>((resolve) => raw.once('connect', resolve));
  raw.write('{kaputt\n');
  await new Promise((resolve) => setTimeout(resolve, 50));

  const client = await connectClient();
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toContain('wait_for_message');
});

test('a host that throws gives the internal error text, without details', async () => {
  const client = await connectClient();
  const waiting = client.callTool({ name: 'wait_for_message', arguments: {} });
  await until(() => connector.status().state === 'ready');
  conv.send('Hallo', []);
  await waiting;

  vi.spyOn(conv, 'callTool').mockImplementation(() => { throw new Error('geheime Details'); });
  const failed = await client.callTool({ name: 'get_open_transactions', arguments: {} });
  expect(failed.isError).toBe(true);
  expect(textOf(failed)).toBe('Internal error.');
});

test('a transport that closes itself closes the socket', async () => {
  const raw = net.connect(sockPath);
  sockets.push(raw);
  raw.on('error', () => {});
  await new Promise<void>((resolve) => raw.once('connect', resolve));
  const closed = new Promise<void>((resolve) => raw.once('close', () => resolve()));
  // Mehr als die Puffergrenze ohne Zeilenende: der Transport schließt sich selbst.
  raw.write('x'.repeat(11 * 1024 * 1024));
  await closed;
});
