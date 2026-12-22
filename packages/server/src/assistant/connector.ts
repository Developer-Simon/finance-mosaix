import type { AssistantConnector, ConnectorStatus, ToolResult } from '@mosaix/core/assistant';

/** Der Kern, der die Nachrichten führt. Conversation erfüllt die Schnittstelle. */
export interface ToolHost {
  callTool(messageId: string, name: string, input: unknown): ToolResult;
  reply(messageId: string, text: string): boolean;
  cancel(): void;
}

export type WaitResult =
  | { type: 'message'; text: string; transactionCount: number }
  | { type: 'empty' }        // Zeit je Aufruf abgelaufen, erneut warten
  | { type: 'waiting' }      // ein wait derselben Sitzung läuft bereits, nicht erneut aufrufen
  | { type: 'closed' }       // Sitzung beendet, nicht erneut warten
  | { type: 'occupied' };    // ein anderer Agent ist verbunden

export interface Session { id: symbol; clientName: string }
export interface WaitTimers { progressMs: number; callMs: number; idleMs: number }

interface Message { id: string; text: string; transactionCount: number }

/** Ein offenes wait. settle löst es einmal auf. */
interface Waiter { settle(result: WaitResult): void }

interface Connected {
  session: Session;
  waiter: Waiter | null;
  delivered: string | null;   // Id der zuletzt zugestellten Nachricht ohne Antwort
  idle: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_TIMERS: WaitTimers = { progressMs: 300_000, callMs: 50_000, idleMs: 900_000 };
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
  private readonly timers: WaitTimers;

  constructor(private readonly onChange: () => void, timers: WaitTimers = DEFAULT_TIMERS) {
    this.timers = timers;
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
    if (conn.waiter !== null) return Promise.resolve({ type: 'waiting' });

    if (this.pending !== null) {
      const message = this.pending;
      this.pending = null;
      return Promise.resolve(this.hand(conn, message));
    }

    return new Promise<WaitResult>((resolve) => {
      let settled = false;
      const progressTimer = setInterval(progress, this.timers.progressMs);
      let callTimer: ReturnType<typeof setTimeout> | null = null;
      const onAbort = () => settle({ type: 'empty' });

      const settle = (result: WaitResult): void => {
        if (settled) return;
        settled = true;
        clearInterval(progressTimer);
        if (callTimer !== null) clearTimeout(callTimer);
        signal.removeEventListener('abort', onAbort);
        if (conn.waiter === waiter) conn.waiter = null;
        resolve(result);
      };
      const waiter: Waiter = { settle };

      signal.addEventListener('abort', onAbort, { once: true });
      // Claude Code wartet über den Aufruf hinaus; andere Clients bekommen nach callMs ein leeres Ergebnis.
      if (session.clientName !== CLAUDE_CODE) {
        callTimer = setTimeout(() => settle({ type: 'empty' }), this.timers.callMs);
      }
      conn.waiter = waiter;
    });
  }

  /** Führt ein Werkzeug der zuletzt zugestellten Nachricht aus. */
  callTool(session: Session, name: string, input: unknown): ToolResult {
    const conn = this.connected;
    if (conn === null || conn.session.id !== session.id || conn.delivered === null || this.host === null) {
      return { ok: false, error: 'no_message' };
    }
    return this.host.callTool(conn.delivered, name, input);
  }

  /** Antwortet auf die zuletzt zugestellte Nachricht. false, wenn keine läuft. */
  reply(session: Session, text: string): boolean {
    const conn = this.connected;
    if (conn === null || conn.session.id !== session.id || conn.delivered === null || this.host === null) return false;
    const ok = this.host.reply(conn.delivered, text);
    if (ok) conn.delivered = null;
    return ok;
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
    return { state: 'ready', name: displayName(conn.session.clientName) };
  }

  /** Stellt eine Nachricht zu, oder legt sie bis zum nächsten wait ab. */
  deliver(message: Message): void {
    const conn = this.connected;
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
    const conn: Connected = { session, waiter: null, delivered: null, idle: null };
    this.armIdle(conn);
    return conn;
  }

  /** Merkt die Nachricht als zugestellt und setzt den Idle-Zähler neu. */
  private hand(conn: Connected, message: Message): WaitResult {
    conn.delivered = message.id;
    this.armIdle(conn);
    return { type: 'message', text: message.text, transactionCount: message.transactionCount };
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
    const unanswered = conn.delivered !== null || this.pending !== null;
    conn.delivered = null;
    this.pending = null;
    this.connected = null;
    if (unanswered) this.host?.cancel();
    this.onChange();
  }
}
