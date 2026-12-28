import { randomBytes, randomInt } from 'node:crypto';
import { computeOverrides, jitterAmount, type ChainStore } from './amounts.ts';
import { findLeaks, type Leak } from './check.ts';
import { loadAllow } from './allowlist.ts';
import { extractPages } from './extract.ts';
import { anonymizeLine, groupLines } from './lines.ts';
import { toLayoutText } from './layout.ts';
import { findProfile } from './profiles/index.ts';
import { renderPdf } from './render.ts';
import { buildReport } from './report.ts';
import type { Context, Replacement, Secrets } from './rules.ts';
import { planTerms } from './terms.ts';
import type { PageText, TextItem } from './types.ts';

export type AnonymizeOptions = {
  names: string[];
  allow?: Set<string>; // Standard: loadAllow([])
  secrets?: Secrets; // Standard: newSecrets()
  chain?: ChainStore; // Standard: neue leere Map (Saldenkette)
  label?: string; // Berichtskopf "Bericht:", Standard 'auszug'
  original?: string; // Berichtskopf "Original:", Standard 'unbekannt'
};

export type AnonymizeResult =
  | { ok: true; pdf: Uint8Array; items: PageText[]; layout: string; replacements: number; profile: string | undefined; report: string }
  | { ok: false; reason: 'leak'; leaks: number; profile: string | undefined; report: string }
  | { ok: false; reason: 'no-text' | 'unreadable' };

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function newSecrets(): Secrets {
  return {
    factor: randomInt(3, 10),
    yearShift: randomInt(2, 7),
    key: randomBytes(32).toString('hex'),
  };
}

// Liest die Seiten; Fehler tragen keine Dokumentinhalte.
async function readPages(bytes: Uint8Array): Promise<PageText[] | 'no-text' | 'unreadable'> {
  try {
    // Eine Kopie als reines Uint8Array: pdfjs weist Node-Buffer ab.
    return await extractPages(new Uint8Array(bytes));
  } catch (err) {
    return errorMessage(err) === 'keine Textebene' ? 'no-text' : 'unreadable';
  }
}

// Ab diesem Alter gilt ein Datum ohne Beschriftung als Geburtsdatum.
const MIN_AGE = 16;

// Höchstens so viele Versuche mit frischen Schlüsseln, wenn der Leck-Test ohne echtes Leck anschlägt.
const MAX_ATTEMPTS = 5;

// Gleicher Ablauf wie die Schleife in scripts/pdf-anonymize/cli.ts, im Speicher und ohne Dateien.
// Ohne übergebene secrets/chain (App) wird bei einem Leck mit frischen Schlüsseln wiederholt: der Leck-Test
// schlägt sonst zufällig an, wenn die Fälschung einen Präfix des Originals trifft. Mit übergebenen Werten (CLI)
// gibt es genau einen Versuch.
export async function anonymizeStatement(pdf: Uint8Array, opts: AnonymizeOptions): Promise<AnonymizeResult> {
  const allow = opts.allow ?? loadAllow([]);
  const label = opts.label ?? 'auszug';
  const original = opts.original ?? 'unbekannt';
  const fixed = opts.secrets !== undefined || opts.chain !== undefined;
  const attempts = fixed ? 1 : MAX_ATTEMPTS;

  let result: AnonymizeResult = { ok: false, reason: 'unreadable' };
  for (let i = 0; i < attempts; i++) {
    const secrets = opts.secrets ?? newSecrets();
    const chain: ChainStore = opts.chain ?? new Map();
    result = await attempt(pdf, { allow, label, original, names: opts.names }, secrets, chain);
    if (result.ok || result.reason !== 'leak') return result;
  }
  return result;
}

type AttemptOptions = { names: string[]; allow: Set<string>; label: string; original: string };

async function attempt(
  pdf: Uint8Array,
  opts: AttemptOptions,
  secrets: Secrets,
  chain: ChainStore,
): Promise<AnonymizeResult> {
  const { allow, label, original } = opts;

  const pages = await readPages(pdf);
  if (typeof pages === 'string') return { ok: false, reason: pages };

  const lines = pages.flatMap((page, i) => groupLines(page, i + 1));
  const profile = findProfile(lines);

  const ctx: Context = { secrets, allow, log: new Map(), birthYearMax: new Date().getFullYear() - MIN_AGE };
  let overrides: Map<number, Map<number, number>> | undefined;
  if (profile) {
    const key = secrets.key;
    ctx.mapAmount = (cents) => jitterAmount(cents, key);
    overrides = computeOverrides(profile.plan(lines), secrets.key, chain);
  } else {
    Object.assign(ctx, planTerms(lines.map((line) => line.text), secrets));
  }

  const itemsPerPage: TextItem[][] = pages.map(() => []);
  lines.forEach((line, index) => {
    ctx.bareTerms = ctx.bareTermLines?.get(index);
    for (const item of anonymizeLine(line, ctx, overrides?.get(index))) {
      if (item.str !== '') itemsPerPage[line.page - 1]!.push(item);
    }
  });
  const anon: PageText[] = pages.map((page, i) => ({
    width: page.width,
    height: page.height,
    items: itemsPerPage[i]!,
  }));
  const out = await renderPdf(anon);

  // Die Ausgabe wird erneut gelesen; geprüft werden die gerenderten Bytes, nicht die Zwischenstände.
  const reread = await readPages(out);
  if (typeof reread === 'string') return { ok: false, reason: reread };
  const leaks: Leak[] = findLeaks(reread, { names: opts.names, replacements: [...ctx.log.values()] });

  const replacements: Replacement[] = [...ctx.log.values()];
  const report = buildReport(label, original, profile?.id, secrets, replacements, pages, leaks);
  if (leaks.length > 0) {
    return { ok: false, reason: 'leak', leaks: leaks.length, profile: profile?.id, report };
  }

  return {
    ok: true,
    pdf: out,
    items: anon,
    layout: anon.map((page) => toLayoutText(page)).join('\f\n'),
    replacements: replacements.length,
    profile: profile?.id,
    report,
  };
}
