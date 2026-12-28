import type { AssistantConnector, ConnectorStatus, ToolResult } from '@mosaix/core/assistant';

/** Der Kern, der die Nachrichten führt. Conversation erfüllt die Schnittstelle. */
export interface ToolHost {
  callTool(messageId: string, name: string, input: unknown): ToolResult;
  reply(messageId: string, text: string): boolean;
  cancel(): void;
}

export type WaitResult =
  | { type: 'message'; text: string; transactionCount: number; balanceCase?: true }
  | { type: 'empty' }        // Zeit je Aufruf abgelaufen, erneut warten
  | { type: 'waiting' }      // ein wait derselben Sitzung läuft bereits, nicht erneut aufrufen
  | { type: 'closed' }       // Sitzung beendet, nicht erneut warten
  | { type: 'occupied' };    // ein anderer Agent ist verbunden

export interface Session { id: symbol; clientName: string }
export interface WaitTimers {
  progressMs: number;
  callMs: number;
  idleMs: number;
  warmMs: number;        // so lange nach der letzten Anfrage endet ein wait, um den Cache warm zu halten
  warmLimitMs: number;   // so lange ohne Nachricht aus der App wird noch geweckt
  staleMs: number;       // ohne offenes wait und ohne Anfrage gilt der Agent danach als stumm
  staleBusyMs: number;   // dasselbe, solange eine Nachricht unbeantwortet ist
}

interface Message { id: string; text: string; transactionCount: number; balanceCase?: true }

/** Ein offenes wait. settle löst es einmal auf; delivered: das Ergebnis erreicht das Modell. */
interface Waiter { settle(result: WaitResult, delivered?: boolean): void }

interface Connected {
  session: Session;
  waiter: Waiter | null;
  delivered: string | null;   // Id der zuletzt zugestellten Nachricht ohne Antwort
  idle: ReturnType<typeof setTimeout> | null;
  warm: ReturnType<typeof setTimeout> | null;
  quiet: ReturnType<typeof setTimeout> | null;
  stale: boolean;
  lastRequest: number;        // letzte Anfrage an das Modell
  lastMessage: number;        // letzte Nachricht aus der App, sonst Beginn der Sitzung
}

const DEFAULT_TIMERS: WaitTimers = {
  progressMs: 300_000, callMs: 50_000, idleMs: 900_000, warmMs: 55 * 60_000, warmLimitMs: 4 * 60 * 60_000,
  staleMs: 30_000, staleBusyMs: 120_000,
};
/** Lebensdauer des Prompt-Cache von Claude Code nach der letzten Anfrage. */
const CACHE_MS = 60 * 60_000;
const CLAUDE_CODE = 'claude-code';
const NAME_LIMIT = 40;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Anzeigename: Claude Code fest, sonst der gemeldete Name ohne Steuerzeichen, auf 40 Zeichen gekürzt. */
function displayName(clientName: string): string {
  if (clientName === CLAUDE_CODE) return 'Claude Code';
  return Array.from(clientName.replace(CONTROL, '')).slice(0, NAME_LIMIT).join('');
}

/** Anschluss für einen MCP-Agenten. Der erste wait-Aufrufer ist verbunden, bis er beendet wird. */
export class McpConnector implements AssistantConnector {
  readonly kind = 'mcp';
  private host: ToolHost | null = null;
  private connected: Connected | null = null;
  private pending: Message | null = null;
  private keepWarm = false;
  private readonly timers: WaitTimers;

  constructor(
    private readonly onChange: () => void,
    timers: Partial<WaitTimers> = {},
    private readonly now: () => number = Date.now,
  ) {
    this.timers = { ...DEFAULT_TIMERS, ...timers };
  }

  /** Schaltet das Warmhalten um; wirkt auch auf ein offenes wait. */
  setKeepCacheWarm(on: boolean): void {
    this.keepWarm = on;
    if (this.connected !== null) this.armWarm(this.connected);
  }

  /** Ablauf des Prompt-Cache als ISO-Zeit. null ohne Verbindung und bei anderen Clients als Claude Code. */
  cacheExpiresAt(): string | null {
    const conn = this.connected;
    if (conn === null || conn.session.clientName !== CLAUDE_CODE) return null;
    return new Date(conn.lastRequest + CACHE_MS).toISOString();
  }

  /** Setzt den Kern. null beendet die Sitzung und räumt alle Zeitgeber ab. */
  setHost(host: ToolHost | null): void {
    this.host = host;
    if (host !== null || this.connected === null) return;
    this.end(this.connected);
  }

  /** Wartet auf die nächste Nachricht. progress kommt alle progressMs, solange gewartet wird. */
  wait(session: Session, signal: AbortSignal, progress: () => void): Promise<WaitResult> {
    if (signal.aborted) return Promise.resolve({ type: 'empty' });
    if (this.connected === null) {
      this.connected = this.start(session);
      this.onChange();
    } else if (this.connected.session.id !== session.id) {
      return Promise.resolve({ type: 'occupied' });
    }
    const conn = this.connected;
    // Ein laufendes wait derselben Sitzung bleibt unberührt; der neue Aufruf endet sofort.
    if (conn.waiter !== null) {
      this.touch(conn);
      return Promise.resolve({ type: 'waiting' });
    }

    if (this.pending !== null) {
      const message = this.pending;
      this.pending = null;
      const result = this.hand(conn, message);
      this.touch(conn);
      return Promise.resolve(result);
    }

    return new Promise<WaitResult>((resolve) => {
      let settled = false;
      const progressTimer = setInterval(progress, this.timers.progressMs);
      let callTimer: ReturnType<typeof setTimeout> | null = null;
      const onAbort = () => settle({ type: 'empty' }, false);

      const settle = (result: WaitResult, delivered = true): void => {
        if (settled) return;
        settled = true;
        clearInterval(progressTimer);
        if (callTimer !== null) clearTimeout(callTimer);
        signal.removeEventListener('abort', onAbort);
        if (conn.waiter === waiter) conn.waiter = null;
        this.disarmWarm(conn);
        resolve(result);
        // closed meldet end() selbst. Auch ein abgebrochenes wait zählt ab hier als Warten auf den Agenten.
        if (delivered && result.type !== 'closed') this.touch(conn);
        else if (result.type !== 'closed') this.armQuiet(conn);
      };
      const waiter: Waiter = { settle };

      signal.addEventListener('abort', onAbort, { once: true });
      // Claude Code wartet über den Aufruf hinaus; andere Clients bekommen nach callMs ein leeres Ergebnis.
      if (session.clientName !== CLAUDE_CODE) {
        callTimer = setTimeout(() => settle({ type: 'empty' }), this.timers.callMs);
      }
      conn.waiter = waiter;
      // Auch der wait-Aufruf selbst ist eine Anfrage an das Modell.
      this.touch(conn);
    });
  }

  /** Führt ein Werkzeug der zuletzt zugestellten Nachricht aus. */
  callTool(session: Session, name: string, input: unknown): ToolResult {
    const conn = this.connected;
    if (conn === null || conn.session.id !== session.id) return { ok: false, error: 'no_message' };
    const result: ToolResult = conn.delivered === null || this.host === null
      ? { ok: false, error: 'no_message' }
      : this.host.callTool(conn.delivered, name, input);
    this.touch(conn);
    return result;
  }

  /** Antwortet auf die zuletzt zugestellte Nachricht. false, wenn keine läuft. */
  reply(session: Session, text: string): boolean {
    const conn = this.connected;
    if (conn === null || conn.session.id !== session.id) return false;
    const ok = conn.delivered !== null && this.host !== null && this.host.reply(conn.delivered, text);
    if (ok) conn.delivered = null;
    this.touch(conn);
    return ok;
  }

  /** Trennt den Agenten von außen: das offene wait endet als closed, eine laufende Nachricht wird abgebrochen. */
  disconnect(): void {
    if (this.connected !== null) this.end(this.connected);
  }

  /** Die Verbindung dieser Sitzung endet. Eine unbeantwortete Nachricht wird am Kern abgebrochen. */
  release(session: Session): void {
    const conn = this.connected;
    if (conn === null || conn.session.id !== session.id) return;
    this.end(conn);
  }

  status(): ConnectorStatus {
    const conn = this.connected;
    if (conn === null) return { state: 'disconnected', name: null };
    const name = displayName(conn.session.clientName);
    return conn.stale ? { state: 'ready', name, stale: true } : { state: 'ready', name };
  }

  /** Stellt eine Nachricht zu, oder legt sie bis zum nächsten wait ab. */
  deliver(message: Message): void {
    const conn = this.connected;
    if (conn !== null) conn.lastMessage = this.now();
    if (conn === null || conn.waiter === null) {
      this.pending = message;
      return;
    }
    const waiter = conn.waiter;
    waiter.settle(this.hand(conn, message));
  }

  /** Entfernt eine Nachricht, die noch nicht zugestellt ist, oder vergisst die zugestellte. */
  cancel(messageId: string): void {
    if (this.pending?.id === messageId) this.pending = null;
    if (this.connected?.delivered === messageId) this.connected.delivered = null;
  }

  private start(session: Session): Connected {
    const now = this.now();
    const conn: Connected = {
      session, waiter: null, delivered: null, idle: null, warm: null, quiet: null, stale: false, lastRequest: now, lastMessage: now,
    };
    this.armIdle(conn);
    return conn;
  }

  /** Merkt die Nachricht als zugestellt und setzt den Idle-Zähler neu. */
  private hand(conn: Connected, message: Message): WaitResult {
    conn.delivered = message.id;
    this.armIdle(conn);
    return {
      type: 'message', text: message.text, transactionCount: message.transactionCount,
      ...(message.balanceCase ? { balanceCase: true as const } : {}),
    };
  }

  /** Merkt eine Anfrage an das Modell, stellt den Aufweck-Zeitgeber neu und meldet die Änderung. */
  private touch(conn: Connected): void {
    if (this.connected !== conn) return;
    conn.lastRequest = this.now();
    this.armWarm(conn);
    this.armQuiet(conn);
    this.onChange();
  }

  /** Ein offenes wait ist ein Lebenszeichen. Sonst gilt der Agent nach einer Weile ohne Anfrage als stumm. */
  private armQuiet(conn: Connected): void {
    this.disarmQuiet(conn);
    conn.stale = false;
    if (this.connected !== conn || conn.waiter !== null) return;
    conn.quiet = setTimeout(() => {
      conn.stale = true;
      this.onChange();
    }, conn.delivered === null ? this.timers.staleMs : this.timers.staleBusyMs);
  }

  private disarmQuiet(conn: Connected): void {
    if (conn.quiet !== null) clearTimeout(conn.quiet);
    conn.quiet = null;
  }

  /** Beendet ein offenes wait von Claude Code kurz vor Ablauf des Cache, solange die App noch genutzt wird. */
  private armWarm(conn: Connected): void {
    this.disarmWarm(conn);
    if (!this.keepWarm || conn.waiter === null || conn.session.clientName !== CLAUDE_CODE) return;
    const now = this.now();
    const wakeAt = Math.max(now, conn.lastRequest + this.timers.warmMs);
    if (wakeAt - conn.lastMessage >= this.timers.warmLimitMs) return;
    conn.warm = setTimeout(() => conn.waiter?.settle({ type: 'empty' }), wakeAt - now);
  }

  private disarmWarm(conn: Connected): void {
    if (conn.warm !== null) clearTimeout(conn.warm);
    conn.warm = null;
  }

  /** Schließt nach idleMs ohne Nachricht die Sitzung. Claude Code ist davon ausgenommen. */
  private armIdle(conn: Connected): void {
    if (conn.idle !== null) clearTimeout(conn.idle);
    conn.idle = null;
    if (conn.session.clientName === CLAUDE_CODE) return;
    conn.idle = setTimeout(() => this.end(conn), this.timers.idleMs);
  }

  /** Beendet die Sitzung: das offene wait endet als closed, eine unbeantwortete Nachricht wird abgebrochen. */
  private end(conn: Connected): void {
    if (this.connected !== conn) return;
    if (conn.idle !== null) clearTimeout(conn.idle);
    conn.idle = null;
    conn.waiter?.settle({ type: 'closed' });
    this.disarmQuiet(conn);
    const unanswered = conn.delivered !== null || this.pending !== null;
    conn.delivered = null;
    this.pending = null;
    this.connected = null;
    if (unanswered) this.host?.cancel();
    this.onChange();
  }
}
