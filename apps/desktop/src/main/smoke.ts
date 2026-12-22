import { spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { anonymizeStatement } from '@mosaix/anonymize';

export async function checkHealth(baseUrl: string, token: string, timeoutMs = 10000): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    void res.body?.cancel();
    return res.status === 200;
  } catch {
    return false;
  }
}

const SMOKE_NAME = 'smoke';
const SMOKE_PASSWORD = 'smoke-passwort-1';
const XLSX_MAGIC = Buffer.from('PK\x03\x04', 'binary');

// Walks an encrypted book through create, close, wrong password, open and export against the running server.
export async function smokeBook(baseUrl: string, token: string, fetchFn: typeof fetch = fetch): Promise<void> {
  const send = (method: string, path: string, body?: unknown): Promise<Response> =>
    fetchFn(`${baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });

  const created = await send('POST', '/api/books', { name: SMOKE_NAME, password: SMOKE_PASSWORD });
  if (created.status !== 201 && created.status !== 200) {
    throw new Error(`smoke create book: expected 201, got ${created.status}`);
  }
  const { id } = (await created.json()) as { id: string };

  const closed = await send('POST', `/api/books/${id}/close`);
  void closed.body?.cancel();
  if (closed.status < 200 || closed.status >= 300) {
    throw new Error(`smoke close book: expected 2xx, got ${closed.status}`);
  }

  const wrong = await send('POST', `/api/books/${id}/open`, { password: 'falsch' });
  void wrong.body?.cancel();
  if (wrong.status < 400 || wrong.status >= 500) {
    throw new Error(`smoke open with wrong password: expected 4xx, got ${wrong.status} (wrong password was not rejected)`);
  }

  const opened = await send('POST', `/api/books/${id}/open`, { password: SMOKE_PASSWORD });
  void opened.body?.cancel();
  if (opened.status !== 200) {
    throw new Error(`smoke open book: expected 200, got ${opened.status}`);
  }

  const exported = await send('GET', `/api/books/${id}/exports/2026/file?bookings=false`);
  if (exported.status !== 200) {
    void exported.body?.cancel();
    throw new Error(`smoke export: expected 200, got ${exported.status}`);
  }
  const bytes = Buffer.from(await exported.arrayBuffer());
  if (!bytes.subarray(0, XLSX_MAGIC.length).equals(XLSX_MAGIC)) {
    throw new Error('smoke export: response is not an xlsx file (missing PK header)');
  }
}

// Lädt ein Ein-Zeilen-PDF als Kontoauszug hoch. Es hat eine Textebene, aber keinen erkannten Bank-Parser:
// die Antwort muss `unsupported` sein. Nur so läuft pdfjs im gebauten Server bis zur Textebene.
// Jeder andere Grund heißt, dass die Lesekette bricht; nur der Grund wird gemeldet, nie der Inhalt.
export async function smokeStatement(baseUrl: string, token: string, fetchFn: typeof fetch = fetch): Promise<void> {
  const send = (method: string, path: string, opts: { json?: unknown; pdf?: Uint8Array; fileName?: string } = {}): Promise<Response> =>
    fetchFn(`${baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(opts.pdf !== undefined ? { 'content-type': 'application/octet-stream', 'x-file-name': opts.fileName ?? 'smoke.pdf' } : {}),
        ...(opts.json !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: opts.pdf !== undefined ? Buffer.from(opts.pdf) : opts.json === undefined ? undefined : JSON.stringify(opts.json),
      signal: AbortSignal.timeout(10000),
    });

  const created = await send('POST', '/api/books', { json: { name: 'smoke-auszug', password: SMOKE_PASSWORD } });
  if (created.status !== 201 && created.status !== 200) {
    throw new Error(`smoke statement create book: expected 201, got ${created.status}`);
  }
  const { id } = (await created.json()) as { id: string };

  const started = await send('POST', `/api/books/${id}/statement-imports`);
  if (started.status !== 201) {
    void started.body?.cancel();
    throw new Error(`smoke statement start import: expected 201, got ${started.status}`);
  }
  const { importId } = (await started.json()) as { importId: string };

  const uploaded = await send('POST', `/api/books/${id}/statement-imports/${importId}/files`, { pdf: await smokePdf() });
  if (uploaded.status !== 200) {
    void uploaded.body?.cancel();
    throw new Error(`smoke statement upload: expected 200, got ${uploaded.status}`);
  }
  const result = (await uploaded.json()) as { accepted: boolean; rejection?: { reason?: string } };
  if (result.accepted !== false || result.rejection?.reason !== 'unsupported') {
    throw new Error(`smoke statement upload: expected rejection unsupported, got ${result.accepted ? 'accepted' : result.rejection?.reason ?? 'no reason'}`);
  }
}

// Ein-Zeilen-PDF im Speicher. Der Text dient nur dazu, dass die Anonymisierung etwas zu lesen hat.
async function smokePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 100]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Testzeile 12,34 EUR', { x: 20, y: 50, size: 12, font });
  return doc.save();
}

// Runs the anonymizer on a generated PDF. Only the reason code is reported, never document content.
export async function smokeAnonymize(anonymize: typeof anonymizeStatement): Promise<void> {
  const result = await anonymize(await smokePdf(), { names: [] });
  if (result.ok !== true) {
    throw new Error(`smoke anonymize: expected ok, got ${result.reason}`);
  }
}

interface McpEntry { command: string; args: string[]; env: Record<string, string> }

// Schaltet den Assistenten ein, startet genau den Befehl aus mcp.json, fragt initialize und tools/list ab
// und schaltet wieder aus. Fehlermeldungen nennen nur den Schritt, nie Antworten oder Geheimnisse.
export async function smokeAssistant(baseUrl: string, token: string, fetchFn: typeof fetch = fetch, spawnFn: typeof spawn = spawn): Promise<void> {
  const put = (enabled: boolean): Promise<Response> =>
    fetchFn(`${baseUrl}/api/assistant`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
      signal: AbortSignal.timeout(10000),
    });

  const on = await put(true);
  if (on.status !== 200) {
    void on.body?.cancel();
    throw new Error(`smoke assistant switch on: expected 200, got ${on.status}`);
  }
  const { startCommand } = (await on.json()) as { startCommand: string | null };
  let switchedOff = false;
  // Schaltet aus; danach muss der Proxy von selbst beenden.
  const switchOff = async (): Promise<void> => {
    const off = await put(false);
    void off.body?.cancel();
    if (off.status !== 200) throw new Error(`smoke assistant switch off: expected 200, got ${off.status}`);
    switchedOff = true;
  };
  try {
    const configFile = startCommand === null ? undefined : /--mcp-config "([^"]+)"/.exec(startCommand)?.[1];
    if (configFile === undefined) throw new Error('smoke assistant: start command has no mcp-config');
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8')) as { mcpServers?: Record<string, McpEntry> };
    const entry = config.mcpServers?.['finance-mosaix'];
    if (!entry) throw new Error('smoke assistant: mcp.json has no finance-mosaix entry');
    await listTools(entry, spawnFn, switchOff);
  } finally {
    if (!switchedOff) await switchOff();
  }
}

async function listTools(entry: McpEntry, spawnFn: typeof spawn, switchOff: () => Promise<void>): Promise<void> {
  const child = spawnFn(entry.command, entry.args, {
    env: { ...process.env, ...entry.env },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const lines = readline.createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  const send = (msg: object): void => {
    child.stdin!.write(JSON.stringify(msg) + '\n');
  };
  const answer = async (id: number): Promise<{ result?: { tools?: { name: string }[] } }> => {
    for (;;) {
      const next = await within(lines.next(), 10000, `answer ${id}`);
      if (next.done) throw new Error(`smoke assistant: proxy closed its output before answer ${id}`);
      let msg: { id?: number; result?: { tools?: { name: string }[] } };
      try {
        msg = JSON.parse(next.value) as typeof msg;
      } catch {
        throw new Error(`smoke assistant: answer ${id} is not JSON`);
      }
      if (msg.id === id) return msg;
    }
  };
  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mosaix-smoke', version: '0' } } });
    const init = await answer(1);
    if (!init.result) throw new Error('smoke assistant: initialize without result');
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const list = await answer(2);
    if (!list.result?.tools?.some((tool) => tool.name === 'wait_for_message')) {
      throw new Error('smoke assistant: wait_for_message missing in tools/list');
    }
    // stdin bleibt offen: der Proxy endet, weil der Assistent ausgeschaltet wird.
    await switchOff();
    await within(exited, 5000, 'the end of the proxy process');
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`smoke assistant: no ${what} within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
