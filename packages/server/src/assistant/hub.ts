import fs from 'node:fs';
import path from 'node:path';
import { AssistantUnavailableError, type BookRegistry } from '@mosaix/core';
import { Conversation, type ConnectorStatus } from '@mosaix/core/assistant';
import { McpConnector } from './connector';
import { CHAT_START_PROMPT, endpointDir, prepareEndpoint, removeEndpoint, startCommand, type Endpoint, type LaunchSpec } from './endpoint';
import { listen, type Listener } from './listener';
import { serveMcp } from './mcp';

const SETTINGS_FILE = 'assistant-settings.json';

export interface AssistantStatus {
  available: boolean;            // false ohne LaunchSpec, z. B. unter Docker
  enabled: boolean;
  connection: ConnectorStatus;
  startCommand: string | null;   // nur eingeschaltet
  desktop: { config: string; prompt: string } | null;   // nur eingeschaltet
}

export interface AssistantHubOptions {
  registry: BookRegistry;
  dataDir: string;
  launch: LaunchSpec | null;
  version: string;
  env?: NodeJS.ProcessEnv;
}

/** Schaltet den Assistenten ein und aus und hält das eine Gespräch mit dem verbundenen Agenten. */
export class AssistantHub {
  private readonly registry: BookRegistry;
  private readonly dataDir: string;
  private readonly launch: LaunchSpec | null;
  private readonly version: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly connector: McpConnector;
  private readonly listeners = new Set<() => void>();
  private readonly waiters = new Set<() => void>();
  private changes = 1;
  private stopped = false;
  private enabled = false;
  private endpoint: Endpoint | null = null;
  private listener: Listener | null = null;
  private current: { bookId: string; conversation: Conversation } | null = null;
  /** Reihe für Start, Ein/Aus und Stopp: sie laufen nie gleichzeitig. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: AssistantHubOptions) {
    this.registry = opts.registry;
    this.dataDir = opts.dataDir;
    this.launch = opts.launch;
    this.version = opts.version;
    this.env = opts.env ?? process.env;
    this.connector = new McpConnector(() => this.notify());
    this.enabled = opts.launch !== null && readEnabled(path.join(opts.dataDir, SETTINGS_FILE));
  }

  /** Öffnet den Endpunkt, wenn er zuletzt eingeschaltet war. Scheitert das, startet der Server trotzdem aus. */
  start(): Promise<void> {
    return this.serial(async () => {
      if (!this.enabled) return;
      try {
        await this.open();
      } catch {
        this.enabled = false;
        this.notify();
      }
    });
  }

  /** Schaltet ein oder aus und merkt sich den Zustand für den nächsten Start. */
  setEnabled(enabled: boolean): Promise<AssistantStatus> {
    return this.serial(async () => {
      if (enabled) {
        if (this.listener === null) await this.open();
        this.enabled = true;
      } else {
        await this.close();
        this.enabled = false;
      }
      if (this.launch !== null) writeEnabled(this.dataDir, this.enabled);
      this.notify();
      return this.status();
    });
  }

  status(): AssistantStatus {
    return {
      available: this.launch !== null,
      enabled: this.enabled,
      connection: this.connector.status(),
      startCommand: this.enabled && this.endpoint !== null ? startCommand(this.endpoint.configFile) : null,
      desktop: this.enabled && this.endpoint !== null ? { config: this.endpoint.config, prompt: CHAT_START_PROMPT } : null,
    };
  }

  /** Zähler der gemeldeten Änderungen, beginnt bei 1. */
  get revision(): number {
    return this.changes;
  }

  /** Das Gespräch des Buches, falls es das aktuelle ist. Wechselt nie das Buch. */
  active(bookId: string): Conversation | null {
    return this.current?.bookId === bookId ? this.current.conversation : null;
  }

  /** Endet bei einer Änderung nach dem Stand after, nach timeoutMs, mit signal oder mit stop. */
  waitForChange(after: number, timeoutMs: number, signal: AbortSignal): Promise<void> {
    if (after !== this.changes || signal.aborted || this.stopped) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        this.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      signal.addEventListener('abort', done, { once: true });
      this.waiters.add(done);
    });
  }

  /** Das Gespräch des Buches. Ein anderes Buch beendet das bisherige; der Agent bleibt verbunden. */
  conversation(bookId: string): Conversation {
    if (this.current?.bookId === bookId) return this.current.conversation;
    const { db } = this.registry.get(bookId);
    this.detach();
    const conversation = new Conversation(db, () => this.notify());
    // Vorher setzen: connect meldet Änderungen, und ein Listener darf das Gespräch dann lesen.
    this.current = { bookId, conversation };
    conversation.connect(this.connector);
    this.connector.setHost(conversation);
    this.notify();
    return conversation;
  }

  /** Beim Schließen oder Ändern des Passworts: das Gespräch des Buches endet, der Agent bleibt verbunden. */
  dropBook(bookId: string): void {
    if (this.current?.bookId !== bookId) return;
    this.detach();
    this.notify();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Beendet den Hub vor dem Schließen der Bücher. Der gespeicherte Zustand bleibt. */
  stop(): Promise<void> {
    // Sofort wecken: offene Abfragen dürfen das Schließen des Servers nicht aufhalten.
    this.stopped = true;
    this.wake();
    return this.serial(() => this.close());
  }

  /** Führt fn nach dem bisherigen Schritt aus; ein Fehler bricht die Reihe nicht ab. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async open(): Promise<void> {
    if (this.launch === null) throw new AssistantUnavailableError();
    const launch = this.launch;
    let endpoint: Endpoint | null = null;
    try {
      endpoint = prepareEndpoint(endpointDir(this.dataDir, this.env, process.platform), launch, process.platform);
      const listener = await listen(endpoint, (socket) => {
        serveMcp(socket, this.connector, this.version).catch(() => socket.destroy());
      });
      this.listener = listener;
      this.endpoint = endpoint;
    } catch {
      if (endpoint !== null) removeEndpoint(endpoint);
      throw new AssistantUnavailableError();
    }
  }

  /** Schaltet ab: laufende Nachricht abbrechen, Agent trennen, Socket und Dateien entfernen. */
  private async close(): Promise<void> {
    this.detach();
    this.connector.setHost(null);
    const listener = this.listener;
    const endpoint = this.endpoint;
    this.listener = null;
    this.endpoint = null;
    if (listener !== null) await listener.close();
    if (endpoint !== null) removeEndpoint(endpoint);
  }

  /** Schließt das aktuelle Gespräch. Der Agent bleibt am Anschluss, bis der Hub abschaltet. */
  private detach(): void {
    if (this.current === null) return;
    const { conversation } = this.current;
    this.current = null;
    conversation.close();
    conversation.disconnect(this.connector);
  }

  private notify(): void {
    this.changes += 1;
    this.wake();
    for (const listener of this.listeners) listener();
  }

  private wake(): void {
    for (const waiter of [...this.waiters]) waiter();
  }
}

/** Liest den Zustand; fehlt die Datei oder ist sie kaputt, gilt der Assistent als aus. */
function readEnabled(file: string): boolean {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).enabled === true;
  } catch {
    return false;
  }
}

/** Schreibt den Zustand über eine temporäre Datei mit Modus 0600. */
function writeEnabled(dataDir: string, enabled: boolean): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, SETTINGS_FILE);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ enabled }, null, 2), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

/** Liest MOSAIX_ASSISTANT_LAUNCH. Kaputtes JSON oder eine falsche Form gilt als nicht vorhanden. */
export function launchFromEnv(raw: string | undefined): LaunchSpec | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof LaunchSpec, unknown>>;
    const { command, args, env } = value;
    if (typeof command !== 'string' || !Array.isArray(args) || !args.every((a) => typeof a === 'string')) return null;
    if (typeof env !== 'object' || env === null || !Object.values(env).every((v) => typeof v === 'string')) return null;
    return { command, args: args as string[], env: env as Record<string, string> };
  } catch {
    return null;
  }
}
