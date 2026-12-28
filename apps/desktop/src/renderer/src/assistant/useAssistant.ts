import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type {
  AssistantApi, AssistantModel, AssistantStatus, AssistantView, Attachment, BalancePreview, BalanceTarget, DataScope, ScopeSample,
} from '../api/assistant';
import type { Api } from '../api/client';
import { errorText } from '../i18n';

export interface AssistantControl {
  view: AssistantView | null;                       // null bis zur ersten Antwort
  scope: DataScope | null;                          // zeigt ungespeicherte Änderungen sofort
  error: string | null;
  stalled: boolean;                                 // 2 Minuten beschäftigt ohne neuen Eintrag
  start(): void;
  /** false, wenn der Server die Änderung abgelehnt hat. */
  setEnabled(on: boolean): Promise<boolean>;
  setModel(model: AssistantModel | null): Promise<void>;
  setKeepCacheWarm(on: boolean): Promise<void>;
  setScope(scope: DataScope): void;
  send(text: string, attachment: Attachment | null, consent: boolean, balance?: BalanceTarget | null): Promise<boolean>;
  previewBalance(balance: BalanceTarget, text: string): Promise<BalancePreview>;
  setObscure(on: boolean): void;
  /** Lädt die Ansicht neu; null bei Fehler oder ohne Sitzung. */
  refresh(): Promise<AssistantView | null>;
  cancel(): void;
  discard(messageId: string): void;
  clear(disconnect: boolean): Promise<void>;
  forget(noteId: number): Promise<void>;
  sample(attachment: Attachment, scope: DataScope): Promise<ScopeSample>;
}

const RETRY_MS = 2_000;
const STALLED_MS = 120_000;

/** Alles, was zu einem Buch gehört. Ein Buchwechsel ersetzt die Sitzung als Ganzes. */
interface Session {
  bookId: string;
  client: AssistantApi;
  abort: AbortController;
  view: AssistantView | null;
  pending: DataScope | null;                        // letzte noch nicht gespeicherte Auswahl
  saving: Promise<boolean>;                         // Reihe der Speichervorgänge
  settings: Promise<void>;                          // Reihe der Einstellungen
  sending: boolean;
  pollError: string | null;
  actionError: string | null;
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

export function useAssistant(api: Api, bookId: string): AssistantControl {
  const [started, setStarted] = useState(false);
  const [, render] = useReducer((n: number) => n + 1, 0);
  const startedRef = useRef(false);
  const sessionRef = useRef<Session | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;

  // Vor start() gibt es keine Sitzung, damit Shells ohne Assistent-API weiterlaufen.
  const sessionFor = useCallback((id: string): Session | null => {
    if (!startedRef.current) return null;
    const current = sessionRef.current;
    if (current && current.bookId === id && !current.abort.signal.aborted) return current;
    current?.abort.abort();
    sessionRef.current = {
      bookId: id,
      client: apiRef.current.assistant(id),
      abort: new AbortController(),
      view: null,
      pending: null,
      saving: Promise.resolve(true),
      settings: Promise.resolve(),
      sending: false,
      pollError: null,
      actionError: null,
    };
    return sessionRef.current;
  }, []);

  // Eine ältere Ansicht als die gezeigte wird verworfen.
  const apply = useCallback((s: Session, view: AssistantView) => {
    if (s.abort.signal.aborted || (s.view && view.revision < s.view.revision)) return;
    s.view = view;
    render();
  }, []);

  const fail = useCallback((s: Session, error: unknown) => {
    s.actionError = errorText(error);
    render();
  }, []);

  useEffect(() => {
    if (!started) return;
    const session = sessionFor(bookId)!;
    const { signal } = session.abort;
    void (async () => {
      while (!signal.aborted) {
        try {
          const after = session.view?.revision ?? null;
          const view = await session.client.view(after, signal);
          if (signal.aborted) return;
          session.pollError = null;
          // Unter after fällt der Server nur nach einem Neustart: dann gilt sein neuer Stand.
          if (after !== null && view.revision < after) session.view = view;
          else apply(session, view);
          render();
        } catch (error) {
          if (signal.aborted) return;
          session.pollError = errorText(error);
          render();
          await pause(RETRY_MS, signal);
        }
      }
    })();
    return () => session.abort.abort();
  }, [started, bookId, sessionFor, apply]);

  const actions = useMemo(() => {
    const run = (call: (client: AssistantApi) => Promise<AssistantView>): Promise<void> => {
      const s = sessionFor(bookId);
      if (!s) return Promise.resolve();
      s.actionError = null;
      render();
      return call(s.client).then((view) => apply(s, view), (error: unknown) => fail(s, error));
    };

    const changeSettings = (
      change: (client: AssistantApi, enabled: boolean) => Promise<AssistantStatus>,
      enabled?: boolean,
    ): Promise<boolean> => {
      const s = sessionFor(bookId);
      if (!s) return Promise.resolve(false);
      s.actionError = null;
      render();
      // Nacheinander: der mitgeschickte Schalter stammt so immer aus der letzten Antwort.
      const done = s.settings.then(async () => {
        const current = enabled ?? s.view?.status.enabled;
        if (current === undefined) return false;
        try {
          const status = await change(s.client, current);
          if (s.view) s.view = { ...s.view, status };
          render();
          return true;
        } catch (error) {
          fail(s, error);
          return false;
        }
      });
      s.settings = done.then(() => {});
      return done;
    };

    return {
      start: () => {
        startedRef.current = true;
        setStarted(true);
      },
      setEnabled: (on: boolean) => changeSettings((client) => client.setEnabled(on), on),
      setModel: (model: AssistantModel | null) =>
        changeSettings((client, enabled) => client.setEnabled(enabled, { model })).then(() => {}),
      setKeepCacheWarm: (keepCacheWarm: boolean) =>
        changeSettings((client, enabled) => client.setEnabled(enabled, { keepCacheWarm })).then(() => {}),
      setScope: (scope: DataScope) => {
        const s = sessionFor(bookId);
        if (!s) return;
        s.pending = scope;
        s.actionError = null;
        render();
        s.saving = s.saving.then(async () => {
          try {
            const view = await s.client.setScope(scope);
            if (s.pending === scope) s.pending = null;
            apply(s, view);
            render();
          } catch (error) {
            // Überholt: die spätere Auswahl entscheidet.
            if (s.pending !== scope) return true;
            s.pending = null;
            fail(s, error);
            return false;
          }
          return true;
        });
      },
      send: async (text: string, attachment: Attachment | null, consent: boolean, balance: BalanceTarget | null = null) => {
        const s = sessionFor(bookId);
        if (!s || s.sending) return false;
        s.sending = true;
        try {
          // Erst senden, wenn die gezeigte Auswahl gespeichert ist.
          while (s.pending !== null) if (!(await s.saving)) return false;
          if (s.abort.signal.aborted) return false;
          s.actionError = null;
          render();
          // Ohne Differenzfall bleibt der Körper wie bisher.
          apply(s, await s.client.send({ text, attachment, consent, ...(balance === null ? {} : { balance }) }));
          return true;
        } catch (error) {
          fail(s, error);
          return false;
        } finally {
          s.sending = false;
        }
      },
      previewBalance: (balance: BalanceTarget, text: string) => {
        const s = sessionFor(bookId);
        return s
          ? s.client.previewBalance({ balance, text })
          : Promise.reject(new Error('assistant not started'));
      },
      setObscure: (on: boolean) => void run((client) => client.setObscure(on)),
      refresh: async (): Promise<AssistantView | null> => {
        const s = sessionFor(bookId);
        if (!s) return null;
        try {
          apply(s, await s.client.view(null, s.abort.signal));
          return s.view;
        } catch (error) {
          if (!s.abort.signal.aborted) fail(s, error);
          return null;
        }
      },
      cancel: () => void run((client) => client.cancel()),
      discard: (messageId: string) => void run((client) => client.discard(messageId)),
      clear: (disconnect: boolean) => run((client) => client.clear(disconnect)),
      forget: (noteId: number) => run((client) => client.forget(noteId)),
      sample: (attachment: Attachment, scope: DataScope) => {
        const s = sessionFor(bookId);
        return s
          ? s.client.sample({ attachment, scope })
          : Promise.reject(new Error('assistant not started'));
      },
    };
  }, [bookId, sessionFor, apply, fail]);

  // Nach einem Buchwechsel zählt die alte Sitzung schon im ersten Rendern nicht mehr.
  const session = sessionRef.current?.bookId === bookId ? sessionRef.current : null;
  const view = session?.view ?? null;

  const busyKey = view?.busy ? `${bookId}:${view.entries.length}` : null;
  const [stalledKey, setStalledKey] = useState<string | null>(null);
  useEffect(() => {
    if (busyKey === null) return;
    setStalledKey(null);
    const timer = setTimeout(() => setStalledKey(busyKey), STALLED_MS);
    return () => clearTimeout(timer);
  }, [busyKey]);

  return {
    ...actions,
    view,
    scope: session?.pending ?? view?.scope ?? null,
    error: session?.actionError ?? session?.pollError ?? null,
    stalled: busyKey !== null && stalledKey === busyKey,
  };
}
