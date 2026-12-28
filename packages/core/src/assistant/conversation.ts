import type { Db } from '../db/database';
import { AssistantUnavailableError } from '../errors';
import { Anonymizer, type TokenValue } from './anonymizer';
import { balanceCasePayload, type BalanceCase } from './balanceCase';
import { suggestBalanceFixes, type BalanceFix } from './balanceFix';
import { canSend, hasConsent, readObscure, readScope } from './scope';
import { memoryTool, openTransactionsPayload, suggestBookings, TOOLS, type RowSuggestion, type ToolResult } from './tools';
import type { AttachedRow } from './types';
import { readMemory } from './memory';

export interface ConnectorStatus {
  state: 'disconnected' | 'ready';
  name: string | null;
  stale?: true;   // verbunden, aber der Agent wartet nicht mehr und meldet sich nicht
}

/** Anschluss an ein Sprachmodell. Wer die Schleife führt, bleibt offen: deliver kehrt sofort zurück. */
export interface AssistantConnector {
  kind: string;
  status(): ConnectorStatus;
  /** text ist der ersetzte Text. balanceCase steht nur bei einer Nachricht mit Differenzfall. */
  deliver(message: { id: string; text: string; transactionCount: number; balanceCase?: true }): void;
  cancel(messageId: string): void;
}

export type ConversationEntry =
  | { type: 'user'; id: string; text: string; sentText?: string }
  | { type: 'sent'; messageId: string; tool: string; payload: string }
  | { type: 'reply'; messageId: string; text: string; suggestionCount: number; discarded: boolean; values?: Record<string, TokenValue> }
  | { type: 'cancelled'; messageId: string }
  | { type: 'remembered'; noteId: number; text: string }
  | { type: 'fix'; messageId: string; id: string; fix: BalanceFix };

interface Running {
  id: string;
  rows: AttachedRow[];
  touched: Set<string>;   // Zeilenschlüssel, die diese Nachricht gesetzt hat
  balance: { case: BalanceCase; payload: string } | null;   // Differenzfall und seine Nutzlast, bis die Nachricht endet
}

/** Wahr, wenn eine Ausgabe Umsätze, Beispiele oder Notizen trägt. */
function carriesEntries(payload: string): boolean {
  const out = JSON.parse(payload) as Record<string, unknown>;
  return ['transactions', 'examples', 'memory'].some((key) => Array.isArray(out[key]) && (out[key] as unknown[]).length > 0);
}

// Je Zeile die Nachrichten, die sie gesetzt haben, mit dem Stand vor der jeweiligen Nachricht. Oben steht die letzte.
interface RowChange { messageId: string; previous: RowSuggestion | undefined }

const unavailable = (): never => {
  throw new AssistantUnavailableError();
};

const isEmptyObject = (value: unknown): boolean =>
  value === undefined
  || (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0);

export class Conversation {
  private connector: AssistantConnector | null = null;
  private running: Running | null = null;
  private seq = 0;
  private readonly log: ConversationEntry[] = [];
  private readonly suggestionMap = new Map<string, RowSuggestion>();
  private readonly history = new Map<string, RowChange[]>();
  // Kürzel für Namen und Beträge. Der Agent behält sie über „Verlauf löschen“; nur clear(true) und close() ersetzen sie.
  private anonymizer = new Anonymizer();
  private sentNames = false;   // der Agent hat echte Namen gelesen
  private fixSeq = 0;

  constructor(private readonly db: Db, private readonly onChange?: () => void) {}

  /** Die Kürzel der Namen und Beträge, die der Agent sieht. */
  get names(): Anonymizer {
    return this.anonymizer;
  }

  /** Wahr, sobald der Agent echte Namen gelesen hat, etwa über Umsätze, Beispiele oder Notizen. */
  get namesSent(): boolean {
    return this.sentNames;
  }

  /** Verbindet einen Anschluss. false, wenn schon einer verbunden ist. */
  connect(connector: AssistantConnector): boolean {
    if (this.connector !== null) return false;
    this.connector = connector;
    this.changed();
    return true;
  }

  /** Trennt den Anschluss. Eine laufende Nachricht endet dabei als abgebrochen. */
  disconnect(connector: AssistantConnector): void {
    if (this.connector !== connector) return;
    this.cancel();
    this.connector = null;
    this.changed();
  }

  /** Schickt eine Nachricht mit den angehängten Zeilen oder einem Differenzfall. Gibt die Id der Nachricht zurück. */
  send(text: string, rows: AttachedRow[], balance: BalanceCase | null = null): string {
    const connector = this.connector;
    if (connector === null || connector.status().state !== 'ready' || this.running !== null) return unavailable();
    if (text.trim() === '') return unavailable();
    if (!hasConsent(this.db, connector.kind, 'message')) return unavailable();
    if (rows.length > 0 && (!hasConsent(this.db, connector.kind, 'rows') || !canSend(readScope(this.db)))) return unavailable();
    if (balance !== null && (!hasConsent(this.db, connector.kind, 'balances') || rows.length > 0)) return unavailable();

    this.seq += 1;
    const id = `m${this.seq}`;
    const running: Running = { id, rows: [...rows], touched: new Set(), balance: null };
    if (balance !== null) {
      // Die Betragsart wird mit dem ersten Fall festgelegt und bleibt bis zum Neustart der Kürzel.
      this.anonymizer.lock(readObscure(this.db));
      running.balance = { case: balance, payload: balanceCasePayload(balance, this.anonymizer, this.anonymizer.obscured === true) };
    }
    // Ohne Umsatzzeilen werden Namen und Beträge durch Kürzel ersetzt, sobald es Kürzel gibt.
    const sent = rows.length === 0 && this.anonymizer.used
      ? this.anonymizer.outgoing(text, this.anonymizer.obscured === true)
      : text;

    this.running = running;
    this.log.push({ type: 'user', id, text, ...(sent !== text ? { sentText: sent } : {}) });
    this.changed();
    connector.deliver({ id, text: sent, transactionCount: rows.length, ...(balance !== null ? { balanceCase: true as const } : {}) });
    return id;
  }

  /** Führt ein Werkzeug der laufenden Nachricht aus. */
  callTool(messageId: string, name: string, input: unknown): ToolResult {
    const running = this.running;
    if (running === null || running.id !== messageId) return { ok: false, error: 'no_message' };
    if (!TOOLS.some((tool) => tool.name === name)) return { ok: false, error: 'unknown_tool' };

    switch (name) {
      case 'get_open_transactions': {
        // Die Freigaben werden bei jedem Aufruf neu gelesen.
        const scope = readScope(this.db);
        if (running.rows.length > 0 && !canSend(scope)) return { ok: false, error: 'no_fields' };
        if (!isEmptyObject(input)) return { ok: false, error: 'invalid_input' };
        // Mit einem Fall gibt es keine Beispiele und kein Gedächtnis: beides könnte echte Namen enthalten.
        const payloadScope = running.balance === null ? scope : { ...scope, examples: false, memory: false };
        const payload = openTransactionsPayload(this.db, running.rows, payloadScope);
        this.log.push({ type: 'sent', messageId, tool: name, payload });
        if (carriesEntries(payload)) this.sentNames = true;
        this.changed();
        return { ok: true, payload };
      }
      case 'get_balance_case': {
        if (running.balance === null) return { ok: false, error: 'no_case' };
        if (!isEmptyObject(input)) return { ok: false, error: 'invalid_input' };
        // Die Nutzlast ist mit Kürzeln gebaut, deshalb setzt sie keine echten Namen frei.
        const { payload } = running.balance;
        this.log.push({ type: 'sent', messageId, tool: name, payload });
        this.changed();
        return { ok: true, payload };
      }
      case 'suggest_bookings': {
        const outcome = suggestBookings(this.db, running.rows, input);
        if (outcome === null) return { ok: false, error: 'invalid_input' };
        for (const { key, ...suggestion } of outcome.accepted) this.setSuggestion(running, key, suggestion);
        if (outcome.accepted.length > 0) this.changed();
        return { ok: true, payload: outcome.payload };
      }
      case 'suggest_balance_fix': {
        if (running.balance === null) return { ok: false, error: 'no_case' };
        const outcome = suggestBalanceFixes(this.db, running.balance.case, this.anonymizer, input);
        if (outcome === null) return { ok: false, error: 'invalid_input' };
        for (const fix of outcome.fixes) {
          this.fixSeq += 1;
          this.log.push({ type: 'fix', messageId, id: `f${this.fixSeq}`, fix });
        }
        if (outcome.fixes.length > 0) this.changed();
        return { ok: true, payload: outcome.payload };
      }
      case 'remember':
      case 'recall':
      case 'forget': {
        // Mit einem Fall lesen oder schreiben die Notizen keine Namen; sie bleiben ungelesen.
        if (running.balance !== null) return { ok: false, error: 'names_locked' };
        // Ohne Freigabe des Gedächtnisses gibt es keine Antwort; die Notizen bleiben unberührt.
        if (!readScope(this.db).memory) return { ok: false, error: 'memory_off' };
        const outcome = memoryTool(this.db, name, input);
        if (!outcome.ok) return outcome;
        this.log.push({ type: 'sent', messageId, tool: name, payload: outcome.payload });
        if (outcome.saved) this.log.push({ type: 'remembered', noteId: outcome.saved.id, text: outcome.saved.text });
        if (name === 'recall' ? readMemory(this.db).length > 0 : outcome.saved !== undefined) this.sentNames = true;
        this.changed();
        return { ok: true, payload: outcome.payload };
      }
      default:
        return { ok: false, error: 'unknown_tool' };
    }
  }

  /** Beendet die laufende Nachricht mit einer Antwort. false, wenn messageId nicht läuft. */
  reply(messageId: string, text: string): boolean {
    const running = this.running;
    if (running === null || running.id !== messageId) return false;
    // Der Text bleibt roh; die Kürzel werden nur aufgelöst, damit die Oberfläche die Werte zeigen kann.
    const values = this.anonymizer.resolve(text);
    this.log.push({
      type: 'reply', messageId, text, suggestionCount: running.touched.size, discarded: false,
      ...(Object.keys(values).length > 0 ? { values } : {}),
    });
    this.running = null;
    this.changed();
    return true;
  }

  /** Bricht die laufende Nachricht ab. Schon eingetragene Vorschläge bleiben. */
  cancel(): void {
    const running = this.running;
    if (running === null) return;
    this.running = null;
    this.log.push({ type: 'cancelled', messageId: running.id });
    this.connector?.cancel(running.id);
    this.changed();
  }

  /** Stellt die Zeilen dieser Nachricht vor ihr her, außer eine spätere Nachricht hat sie erneut geändert. */
  discard(messageId: string): void {
    if (this.running?.id === messageId) return;
    let changed = false;

    for (const [key, changes] of this.history) {
      // Die Einträge der Nachricht fallen weg. Der Stand vor ihr geht an den nächsten Eintrag, sonst an die Zeile.
      const kept: RowChange[] = [];
      let removed: RowChange | undefined;
      for (const change of changes) {
        if (change.messageId === messageId) {
          removed ??= change;
          continue;
        }
        if (removed) {
          change.previous = removed.previous;
          removed = undefined;
        }
        kept.push(change);
      }
      if (kept.length === changes.length) continue;

      changed = true;
      if (kept.length === 0) this.history.delete(key);
      else this.history.set(key, kept);
      // Lag die Nachricht oben, stellt das den Stand vor ihr her. Sonst bleibt die Zeile unverändert.
      if (removed) {
        if (removed.previous === undefined) this.suggestionMap.delete(key);
        else this.suggestionMap.set(key, removed.previous);
      }
    }

    const index = this.log.findIndex((e) => e.type === 'reply' && e.messageId === messageId);
    if (index >= 0) {
      const entry = this.log[index];
      if (entry?.type === 'reply' && !entry.discarded) {
        this.log[index] = { ...entry, discarded: true };
        changed = true;
      }
    }

    if (changed) this.changed();
  }

  /** Die Prüfung ist beendet oder beginnt neu: Vorschläge verfallen, eine Nachricht mit Anhang endet als abgebrochen. */
  releaseRows(): void {
    const running = this.running;
    if (running !== null && running.rows.length > 0) {
      this.running = null;
      this.log.push({ type: 'cancelled', messageId: running.id });
      this.connector?.cancel(running.id);
    }
    this.suggestionMap.clear();
    this.history.clear();
    this.changed();
  }

  /** Wahr, solange „Verwerfen“ für diese Nachricht noch Zeilen ändern kann. */
  canDiscard(messageId: string): boolean {
    for (const changes of this.history.values()) {
      if (changes.some((change) => change.messageId === messageId)) return true;
    }
    return false;
  }

  /** Löscht den Verlauf: bricht die laufende Nachricht ab, leert Einträge und Verwerfen-Verlauf. Vorschläge bleiben.
   * forget: auch die Kürzel und der Hinweis auf gelesene Namen fallen weg. */
  clear(forget = false): void {
    const running = this.running;
    this.running = null;
    if (running !== null) this.connector?.cancel(running.id);
    this.log.length = 0;
    this.history.clear();
    if (forget) this.resetNames();
    this.changed();
  }

  /** Leert Einträge, Anhang, Vorschläge und Kürzel. Der Anschluss bleibt verbunden. */
  close(): void {
    const running = this.running;
    this.running = null;
    if (running !== null) this.connector?.cancel(running.id);
    this.log.length = 0;
    this.suggestionMap.clear();
    this.history.clear();
    this.resetNames();
    this.changed();
  }

  private resetNames(): void {
    this.anonymizer = new Anonymizer();
    this.sentNames = false;
  }

  get busy(): boolean {
    return this.running !== null;
  }

  get entries(): readonly ConversationEntry[] {
    return this.log;
  }

  suggestions(): ReadonlyMap<string, RowSuggestion> {
    return new Map(this.suggestionMap);
  }

  private setSuggestion(running: Running, key: string, suggestion: RowSuggestion): void {
    const changes = this.history.get(key) ?? [];
    // Hat diese Nachricht die Zeile schon gesetzt, bleibt der Stand von vor der Nachricht erhalten.
    if (changes.at(-1)?.messageId !== running.id) {
      changes.push({ messageId: running.id, previous: this.suggestionMap.get(key) });
      this.history.set(key, changes);
    }
    running.touched.add(key);
    // Nur die genannten Felder ersetzen.
    this.suggestionMap.set(key, { ...this.suggestionMap.get(key), ...suggestion });
  }

  private changed(): void {
    this.onChange?.();
  }
}
