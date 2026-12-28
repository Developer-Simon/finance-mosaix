import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AssistantApi, AssistantStatus, AssistantView, DataScope } from '../../src/renderer/src/api/assistant';
import { ApiError, createApi, type Api } from '../../src/renderer/src/api/client';
import { useAssistant } from '../../src/renderer/src/assistant/useAssistant';

interface Deferred<T> { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const status: AssistantStatus = {
  available: true, enabled: true, connection: { state: 'ready', name: 'Claude Code' },
  startCommand: null, desktop: null, model: 'haiku', cacheExpiresAt: null, keepCacheWarm: false,
};
const scope: DataScope = {
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
  examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true,
};
const narrow: DataScope = { fields: { ...scope.fields, purpose: false }, examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true };
const narrower: DataScope = { fields: { ...narrow.fields, direction: false }, examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true };
const view = (over: Partial<AssistantView> = {}): AssistantView => ({
  revision: 1, status, busy: false, entries: [], discardable: [], suggestions: [], scope, consent: { message: true, rows: true, balances: false }, memory: [], balance: { obscure: false, active: null, namesSent: false }, ...over,
});

/** Fälschung je Buch: jede Abfrage bleibt offen, bis der Test sie auflöst. */
const preview = { from: '2026-06', count: 2, limit: 500, tooLarge: false, starts: [{ month: '2026-06', count: 2 }], payload: '{}', outgoingText: 'Hallo' };

function fakeClient() {
  const polls: (Deferred<AssistantView> & { after: number | null; signal: AbortSignal })[] = [];
  const client = {
    view: vi.fn((after: number | null, signal: AbortSignal) => {
      const d = deferred<AssistantView>();
      polls.push({ ...d, after, signal });
      return d.promise;
    }),
    send: vi.fn<AssistantApi['send']>().mockResolvedValue(view({ revision: 3 })),
    cancel: vi.fn<AssistantApi['cancel']>().mockResolvedValue(view({ revision: 3 })),
    discard: vi.fn<AssistantApi['discard']>().mockResolvedValue(view({ revision: 3 })),
    clear: vi.fn<AssistantApi['clear']>().mockResolvedValue(view({ revision: 3 })),
    setScope: vi.fn<AssistantApi['setScope']>(),
    forget: vi.fn<AssistantApi['forget']>().mockResolvedValue(view({ revision: 3 })),
    sample: vi.fn<AssistantApi['sample']>().mockResolvedValue({ count: 0, withheld: 0, sample: null }),
    setEnabled: vi.fn<AssistantApi['setEnabled']>(),
    previewBalance: vi.fn<AssistantApi['previewBalance']>().mockResolvedValue(preview),
    setObscure: vi.fn<AssistantApi['setObscure']>().mockResolvedValue(view({ revision: 3 })),
  } satisfies AssistantApi;
  return { client, polls };
}

function setup() {
  const books: Record<string, ReturnType<typeof fakeClient>> = { a: fakeClient(), b: fakeClient() };
  const assistant = vi.fn((bookId: string) => books[bookId]!.client);
  const api = { assistant } as unknown as Api;
  const hook = renderHook(({ bookId }) => useAssistant(api, bookId), { initialProps: { bookId: 'a' } });
  return { ...hook, assistant, a: books.a!, b: books.b! };
}

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** Startet und liefert die erste Ansicht. */
async function started(first: AssistantView = view()) {
  const env = setup();
  act(() => env.result.current.start());
  env.a.polls[0]!.resolve(first);
  await flush();
  return env;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('long poll', () => {
  test('creates the client only on start', async () => {
    const env = setup();
    expect(env.assistant).not.toHaveBeenCalled();
    expect(env.result.current.view).toBeNull();
    expect(env.result.current.scope).toBeNull();
    act(() => env.result.current.start());
    expect(env.assistant).toHaveBeenCalledWith('a');
    expect(env.a.polls).toHaveLength(1);
    expect(env.a.polls[0]!.after).toBeNull();
  });

  test('a shell without the assistant api renders', () => {
    const hook = renderHook(() => useAssistant({} as Api, 'a'));
    expect(hook.result.current.view).toBeNull();
  });

  test('keeps polling with the shown revision', async () => {
    const env = await started(view({ revision: 4 }));
    expect(env.result.current.view?.revision).toBe(4);
    expect(env.a.polls[1]!.after).toBe(4);
  });

  test('drops a poll answer overtaken by an action', async () => {
    const env = await started(view({ revision: 2 }));
    act(() => env.result.current.cancel());
    await flush();
    env.a.polls[1]!.resolve(view({ revision: 2, busy: true }));
    await flush();
    expect(env.result.current.view?.revision).toBe(3);
    expect(env.result.current.view?.busy).toBe(false);
  });

  test('takes over the view of a restarted server', async () => {
    const env = await started(view({ revision: 7 }));
    env.a.polls[1]!.resolve(view({ revision: 1, busy: true }));
    await flush();
    expect(env.result.current.view?.revision).toBe(1);
    expect(env.result.current.view?.busy).toBe(true);
    expect(env.a.polls[2]!.after).toBe(1);
  });

  test('drops an older view from an action', async () => {
    const env = await started(view({ revision: 7 }));
    act(() => env.result.current.cancel());
    await flush();
    expect(env.result.current.view?.revision).toBe(7);
  });

  test('waits two seconds after an error and tries again', async () => {
    const env = await started();
    env.a.polls[1]!.reject(new ApiError(409, 'book_not_open', ''));
    await flush();
    expect(env.result.current.error).toBe('Das Buch ist nicht geöffnet.');
    await advance(1999);
    expect(env.a.polls).toHaveLength(2);
    await advance(1);
    expect(env.a.polls).toHaveLength(3);
    env.a.polls[2]!.resolve(view({ revision: 2 }));
    await flush();
    expect(env.result.current.error).toBeNull();
  });

  test('a book change aborts, clears and continues with the new book', async () => {
    const env = await started(view({ revision: 7 }));
    env.rerender({ bookId: 'b' });
    expect(env.result.current.view).toBeNull();
    expect(env.a.polls[1]!.signal.aborted).toBe(true);
    expect(env.b.polls[0]!.after).toBeNull();
    env.a.polls[1]!.resolve(view({ revision: 9 }));
    await flush();
    expect(env.result.current.view).toBeNull();
    env.b.polls[0]!.resolve(view({ revision: 1 }));
    await flush();
    expect(env.result.current.view?.revision).toBe(1);
  });

  test('unmounting ends everything', async () => {
    const env = await started();
    env.unmount();
    expect(env.a.polls[1]!.signal.aborted).toBe(true);
    env.a.polls[1]!.reject(new Error('aborted'));
    await advance(5000);
    expect(env.a.polls).toHaveLength(2);
  });
});

describe('scope', () => {
  test('shows the unsaved choice at once and saves one after the other', async () => {
    const env = await started();
    const first = deferred<AssistantView>();
    const second = deferred<AssistantView>();
    env.a.client.setScope.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    act(() => env.result.current.setScope(narrow));
    await flush();
    act(() => env.result.current.setScope(narrower));
    await flush();
    expect(env.result.current.scope).toEqual(narrower);
    expect(env.a.client.setScope).toHaveBeenCalledTimes(1);
    first.resolve(view({ revision: 2, scope: narrow }));
    await flush();
    expect(env.result.current.scope).toEqual(narrower);
    expect(env.a.client.setScope).toHaveBeenLastCalledWith(narrower);
    second.resolve(view({ revision: 3, scope: narrower }));
    await flush();
    expect(env.result.current.scope).toEqual(narrower);
    expect(env.result.current.view?.scope).toEqual(narrower);
  });

  test('narrowing the scope finishes before sending', async () => {
    const env = await started();
    const save = deferred<AssistantView>();
    env.a.client.setScope.mockReturnValue(save.promise);
    let sent!: Promise<boolean>;
    act(() => {
      env.result.current.setScope(narrow);
      sent = env.result.current.send('Hallo', null, false);
    });
    await flush();
    expect(env.a.client.send).not.toHaveBeenCalled();
    save.resolve(view({ revision: 2, scope: narrow }));
    await flush();
    await expect(sent).resolves.toBe(true);
    expect(env.a.client.send).toHaveBeenCalledTimes(1);
  });

  test('a failed scope change blocks sending', async () => {
    const env = await started();
    const save = deferred<AssistantView>();
    env.a.client.setScope.mockReturnValue(save.promise);
    let sent!: Promise<boolean>;
    act(() => {
      env.result.current.setScope(narrow);
      sent = env.result.current.send('Hallo', null, false);
    });
    save.reject(new ApiError(500, 'internal', 'kaputt'));
    await flush();
    await expect(sent).resolves.toBe(false);
    expect(env.a.client.send).not.toHaveBeenCalled();
    expect(env.result.current.scope).toEqual(scope);
    expect(env.result.current.error).not.toBeNull();
  });
});

describe('actions', () => {
  test('send passes the message and never runs twice', async () => {
    const env = await started();
    const pending = deferred<AssistantView>();
    env.a.client.send.mockReturnValue(pending.promise);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = env.result.current.send('Hallo', null, true);
      second = env.result.current.send('Hallo', null, true);
    });
    await flush();
    await expect(second).resolves.toBe(false);
    pending.resolve(view({ revision: 2, busy: true }));
    await flush();
    await expect(first).resolves.toBe(true);
    expect(env.a.client.send).toHaveBeenCalledTimes(1);
    expect(env.a.client.send).toHaveBeenCalledWith({ text: 'Hallo', attachment: null, consent: true });
    expect(env.result.current.view?.busy).toBe(true);
  });

  test('a failed send returns false and reports the error', async () => {
    const env = await started();
    env.a.client.send.mockRejectedValue(new ApiError(409, 'assistant_unavailable', ''));
    let sent!: Promise<boolean>;
    act(() => { sent = env.result.current.send('Hallo', null, false); });
    await flush();
    await expect(sent).resolves.toBe(false);
    expect(env.result.current.error).toBe('Der Assistent kann die Nachricht gerade nicht annehmen.');
  });

  test('cancel, discard and sample reach the client', async () => {
    const env = await started();
    act(() => {
      env.result.current.cancel();
      env.result.current.discard('m1');
    });
    await flush();
    expect(env.a.client.cancel).toHaveBeenCalledTimes(1);
    expect(env.a.client.discard).toHaveBeenCalledWith('m1');
    expect(env.result.current.view?.revision).toBe(3);
    const attachment = { importId: 'i', accounts: {}, keys: ['k'] };
    await expect(env.result.current.sample(attachment, narrow)).resolves.toMatchObject({ count: 0 });
    expect(env.a.client.sample).toHaveBeenCalledWith({ attachment, scope: narrow });
  });

  test('preview, obscure and refresh reach the client', async () => {
    const env = await started(view());
    const balance = { month: '2026-06', accountId: null, from: null };
    await expect(env.result.current.previewBalance(balance, 'Hallo')).resolves.toMatchObject({ count: 2 });
    expect(env.a.client.previewBalance).toHaveBeenCalledWith({ balance, text: 'Hallo' });
    act(() => env.result.current.setObscure(true));
    await flush();
    expect(env.a.client.setObscure).toHaveBeenCalledWith(true);
    expect(env.result.current.view?.revision).toBe(3);
  });

  test('forget reaches the client and takes over the view', async () => {
    const env = await started(view({ memory: [{ id: 7, text: 'Notiz', created: '2026-12-22' }] }));
    await act(() => env.result.current.forget(7));
    expect(env.a.client.forget).toHaveBeenCalledWith(7);
    expect(env.result.current.view?.memory).toEqual([]);
  });

  test('settings take over the returned status and send the current switch', async () => {
    const env = await started();
    env.a.client.setEnabled
      .mockResolvedValueOnce({ ...status, enabled: false })
      .mockResolvedValueOnce({ ...status, enabled: false, model: 'opus' })
      .mockResolvedValueOnce({ ...status, enabled: false, model: 'opus', keepCacheWarm: true });
    await act(async () => {
      const a = env.result.current.setEnabled(false);
      const b = env.result.current.setModel('opus');
      const c = env.result.current.setKeepCacheWarm(true);
      await Promise.all([a, b, c]);
    });
    expect(env.a.client.setEnabled.mock.calls).toEqual([
      [false], [false, { model: 'opus' }], [false, { keepCacheWarm: true }],
    ]);
    expect(env.result.current.view?.status).toMatchObject({ enabled: false, model: 'opus', keepCacheWarm: true });
  });

  test('a failed settings change sets the error without rejecting', async () => {
    const env = await started();
    env.a.client.setEnabled.mockRejectedValue(new ApiError(409, 'assistant_unavailable', ''));
    await act(async () => { await expect(env.result.current.setEnabled(false)).resolves.toBe(false); });
    expect(env.result.current.error).not.toBeNull();
    expect(env.result.current.view?.status.enabled).toBe(true);
  });
});

describe('stalled', () => {
  const user = { type: 'user' as const, id: 'm1', text: 'Hallo' };

  test('after two minutes without a new entry, reset by one', async () => {
    const env = await started(view({ busy: true, entries: [user] }));
    await advance(119_000);
    expect(env.result.current.stalled).toBe(false);
    await advance(1000);
    expect(env.result.current.stalled).toBe(true);
    env.a.polls[1]!.resolve(view({
      revision: 2, busy: true, entries: [user, { type: 'sent', messageId: 'm1', tool: 't', payload: '{}' }],
    }));
    await flush();
    expect(env.result.current.stalled).toBe(false);
    await advance(120_000);
    expect(env.result.current.stalled).toBe(true);
  });

  test('never while idle', async () => {
    const env = await started(view({ entries: [user] }));
    await advance(600_000);
    expect(env.result.current.stalled).toBe(false);
  });
});

describe('api client', () => {
  test('uses the assistant routes', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}'));
    const client = createApi({ apiBase: 'http://x', token: 't' }, fetchFn as unknown as typeof fetch).assistant('b 1');
    const signal = new AbortController().signal;
    await client.view(null, signal);
    await client.view(5, signal);
    await client.send({ text: 'a', attachment: null, consent: false });
    await client.cancel();
    await client.discard('m/1');
    await client.setScope(scope);
    await client.sample({ attachment: { importId: 'i', accounts: {}, keys: [] }, scope });
    await client.setEnabled(true, { model: null });
    await client.forget(7);
    const base = 'http://x/api/books/b%201/assistant';
    expect(fetchFn.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      `GET ${base}`, `GET ${base}?after=5`, `POST ${base}/messages`, `POST ${base}/cancel`,
      `POST ${base}/messages/m%2F1/discard`, `PUT ${base}/scope`, `POST ${base}/sample`,
      'PUT http://x/api/assistant', `DELETE ${base}/memory/7`,
    ]);
    expect(fetchFn.mock.calls[0]![1]?.signal).toBe(signal);
    expect(fetchFn.mock.calls[7]![1]?.body).toBe('{"enabled":true,"model":null}');
  });
});

test('clear passes the disconnect switch and shows the answer', async () => {
  const env = await started();
  await act(() => env.result.current.clear(true));
  expect(env.a.client.clear).toHaveBeenCalledWith(true);
  expect(env.result.current.view!.revision).toBe(3);
});

test('a failed clear shows the error', async () => {
  const env = await started();
  env.a.client.clear.mockRejectedValue(new ApiError(409, 'book_not_open', 'closed'));
  await act(() => env.result.current.clear(false));
  expect(env.result.current.error).not.toBeNull();
});

