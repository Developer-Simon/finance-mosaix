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
