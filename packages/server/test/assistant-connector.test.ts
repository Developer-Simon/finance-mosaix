import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import { McpConnector, type Session, type ToolHost, type WaitResult } from '../src/assistant/connector';

const TIMERS = { progressMs: 300_000, callMs: 50_000, idleMs: 900_000 };
const claude: Session = { id: Symbol('claude'), clientName: 'claude-code' };
const codex: Session = { id: Symbol('codex'), clientName: 'codex' };
const other: Session = { id: Symbol('other'), clientName: 'other' };
const MESSAGE = { id: 'm1', text: 'Hallo', transactionCount: 2 };

let host: { callTool: ReturnType<typeof vi.fn>; reply: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
let onChange: Mock<() => void>;
let connector: McpConnector;

beforeEach(() => {
  vi.useFakeTimers();
  host = {
    callTool: vi.fn(() => ({ ok: true, payload: '{}' })),
    reply: vi.fn(() => true),
    cancel: vi.fn(),
  };
  onChange = vi.fn(() => {});
  connector = new McpConnector(onChange, TIMERS);
  connector.setHost(host as ToolHost);
});

afterEach(() => {
  connector.setHost(null);
  vi.useRealTimers();
});

const signal = () => new AbortController().signal;

/** Startet ein wait und liefert einen Beobachter, der das Ergebnis festhält. */
function waitFor(session: Session, progress = () => {}) {
  let result: WaitResult | undefined;
  const promise = connector.wait(session, signal(), progress).then((r) => { result = r; });
  return { promise, result: () => result };
}

/** Ergebnis eines wait, falls es sofort vorliegt (occupied); sonst undefined. Blockiert nicht. */
async function peek(session: Session): Promise<WaitResult | undefined> {
  const observed = waitFor(session);
  await Promise.resolve();
  await Promise.resolve();
  return observed.result();
}

test('the first waiting session is connected, others get occupied', async () => {
  const first = waitFor(claude);
  expect(await peek(other)).toEqual({ type: 'occupied' });
  expect(connector.status()).toEqual({ state: 'ready', name: 'Claude Code' });
  expect(onChange).toHaveBeenCalled();
  connector.deliver(MESSAGE);
  await first.promise;
});

test('other sessions get no_message from callTool and false from reply', () => {
  void connector.wait(claude, signal(), () => {});
  connector.deliver(MESSAGE);
  expect(connector.callTool(other, 'get_open_transactions', {})).toEqual({ ok: false, error: 'no_message' });
  expect(connector.reply(other, 'Antwort')).toBe(false);
  expect(host.callTool).not.toHaveBeenCalled();
});

test('status name is shortened to 40 characters and stripped of control characters', () => {
  const long: Session = { id: Symbol('long'), clientName: `a\u0007b\nc${'x'.repeat(60)}` };
  void connector.wait(long, signal(), () => {});
  const name = connector.status().name;
  expect(name).not.toBeNull();
  expect(name).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
  expect(Array.from(name!)).toHaveLength(40);
  expect(name!.startsWith('abcx')).toBe(true);
});

test('a message is delivered exactly once and kept until the next wait', async () => {
  connector.deliver(MESSAGE);
  const first = waitFor(claude);
  await first.promise;
  expect(first.result()).toEqual({ type: 'message', text: 'Hallo', transactionCount: 2 });
  connector.deliver({ id: 'm2', text: 'Zweite', transactionCount: 0 });
  const next = waitFor(claude);
  await next.promise;
  expect(next.result()).toEqual({ type: 'message', text: 'Zweite', transactionCount: 0 });
});

test('cancel removes a message that is still waiting', async () => {
  connector.deliver(MESSAGE);
  connector.cancel(MESSAGE.id);
  const pending = waitFor(codex);
  vi.advanceTimersByTime(TIMERS.callMs);
  await pending.promise;
  expect(pending.result()).toEqual({ type: 'empty' });
});

test('a second wait of the same session resolves at once with waiting and leaves the first untouched', async () => {
  const first = waitFor(claude);
  const second = waitFor(claude);
  await second.promise;
  expect(second.result()).toEqual({ type: 'waiting' });
  expect(first.result()).toBeUndefined();
  connector.deliver(MESSAGE);
  await first.promise;
  expect(first.result()).toEqual({ type: 'message', text: 'Hallo', transactionCount: 2 });
});

test('after the first wait settled by abort, a new wait of the same session waits normally', async () => {
  const controller = new AbortController();
  const aborted = connector.wait(claude, controller.signal, () => {});
  controller.abort();
  await aborted;
  const next = waitFor(claude);
  await Promise.resolve();
  expect(next.result()).toBeUndefined();
  connector.deliver(MESSAGE);
  await next.promise;
  expect(next.result()).toEqual({ type: 'message', text: 'Hallo', transactionCount: 2 });
});

test('an abort removes only the wait, the session stays connected', async () => {
  const controller = new AbortController();
  const aborted = connector.wait(claude, controller.signal, () => {});
  controller.abort();
  await expect(aborted).resolves.toEqual({ type: 'empty' });
  expect(connector.status().state).toBe('ready');
  expect(await peek(other)).toEqual({ type: 'occupied' });
});

test('Claude Code waits 45 minutes with nine progress calls and then gets the message', async () => {
  const progress = vi.fn();
  const waiting = waitFor(claude, progress);
  vi.advanceTimersByTime(45 * 60_000);
  expect(progress).toHaveBeenCalledTimes(9);
  expect(waiting.result()).toBeUndefined();
  connector.deliver(MESSAGE);
  await waiting.promise;
  expect(waiting.result()).toEqual({ type: 'message', text: 'Hallo', transactionCount: 2 });
});

test('codex gets empty every 50 seconds and closed after 15 minutes in total', async () => {
  let waiting = waitFor(codex);
  for (let i = 0; i < 17; i++) {
    vi.advanceTimersByTime(50_000);
    await waiting.promise;
    expect(waiting.result()).toEqual({ type: 'empty' });
    expect(connector.status().state).toBe('ready');
    waiting = waitFor(codex);
  }
  // Der 18. Aufruf startet bei 850 Sekunden; die Sitzung endet bei 900 Sekunden.
  vi.advanceTimersByTime(TIMERS.idleMs - 850_000);
  await waiting.promise;
  expect(waiting.result()).toEqual({ type: 'closed' });
  expect(connector.status()).toEqual({ state: 'disconnected', name: null });
});

test('the idle timer restarts with a delivered message', async () => {
  let waiting = waitFor(codex);
  for (let i = 0; i < 12; i++) {
    vi.advanceTimersByTime(50_000);
    await waiting.promise;
    waiting = waitFor(codex);
  }
  // 600 Sekunden vergangen; die Nachricht setzt den Idle-Zähler neu.
  connector.deliver(MESSAGE);
  await waiting.promise;
  expect(waiting.result()).toEqual({ type: 'message', text: 'Hallo', transactionCount: 2 });
  connector.reply(codex, 'x');
  vi.advanceTimersByTime(600_000);
  expect(connector.status().state).toBe('ready');
});

test('callTool and reply refer to the last delivered message', async () => {
  const waiting = waitFor(claude);
  connector.deliver(MESSAGE);
  await waiting.promise;
  expect(connector.callTool(claude, 'suggest_categories', { suggestions: [] })).toEqual({ ok: true, payload: '{}' });
  expect(host.callTool).toHaveBeenCalledWith('m1', 'suggest_categories', { suggestions: [] });
  expect(connector.reply(claude, 'Fertig')).toBe(true);
  expect(host.reply).toHaveBeenCalledWith('m1', 'Fertig');
  expect(connector.reply(claude, 'Noch einmal')).toBe(false);
});

test('release cancels an unanswered delivered message on the host and frees the session', async () => {
  const waiting = waitFor(claude);
  connector.deliver(MESSAGE);
  await waiting.promise;
  connector.release(claude);
  expect(host.cancel).toHaveBeenCalledTimes(1);
  expect(connector.status().state).toBe('disconnected');
});

test('idle close cancels an unanswered delivered message on the host', async () => {
  const waiting = waitFor(codex);
  connector.deliver(MESSAGE);
  await waiting.promise;
  vi.advanceTimersByTime(TIMERS.idleMs);
  expect(host.cancel).toHaveBeenCalledTimes(1);
  expect(connector.status().state).toBe('disconnected');
});

test('release after a reply does not cancel on the host', async () => {
  const waiting = waitFor(claude);
  connector.deliver(MESSAGE);
  await waiting.promise;
  connector.reply(claude, 'Fertig');
  connector.release(claude);
  expect(host.cancel).not.toHaveBeenCalled();
});

test('cancel from the host is harmless and clears the delivered message', async () => {
  const waiting = waitFor(claude);
  connector.deliver(MESSAGE);
  await waiting.promise;
  expect(() => connector.cancel('m1')).not.toThrow();
  expect(connector.callTool(claude, 'get_open_transactions', {})).toEqual({ ok: false, error: 'no_message' });
  connector.release(claude);
  expect(host.cancel).not.toHaveBeenCalled();
});

test('setHost(null) and release clear all timers', () => {
  const progress = vi.fn();
  void connector.wait(codex, signal(), progress);
  connector.setHost(null);
  vi.advanceTimersByTime(TIMERS.idleMs * 2);
  expect(progress).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('release with a pending message clears it, cancels on the host and a new session gets nothing', async () => {
  const controller = new AbortController();
  void connector.wait(claude, controller.signal, () => {});
  controller.abort();
  connector.deliver(MESSAGE);
  connector.release(claude);
  expect(host.cancel).toHaveBeenCalledTimes(1);
  const next = waitFor(other);
  vi.advanceTimersByTime(TIMERS.callMs);
  await next.promise;
  expect(next.result()).toEqual({ type: 'empty' });
});

test('idle close with a pending message clears it, cancels on the host and a new session gets nothing', async () => {
  const controller = new AbortController();
  void connector.wait(codex, controller.signal, () => {});
  controller.abort();
  connector.deliver(MESSAGE);
  vi.advanceTimersByTime(TIMERS.idleMs);
  expect(host.cancel).toHaveBeenCalledTimes(1);
  expect(connector.status().state).toBe('disconnected');
  const next = waitFor(other);
  vi.advanceTimersByTime(TIMERS.callMs);
  await next.promise;
  expect(next.result()).toEqual({ type: 'empty' });
});

test('an aborted wait keeps the session and the pending message', async () => {
  const controller = new AbortController();
  void connector.wait(claude, controller.signal, () => {});
  controller.abort();
  connector.deliver(MESSAGE);
  expect(connector.status().state).toBe('ready');
  const next = waitFor(claude);
  await next.promise;
  expect(next.result()).toEqual({ type: 'message', text: 'Hallo', transactionCount: 2 });
});
