import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findLeaks } from '@mosaix/anonymize/check';
import { buildComdirect } from './comdirect.ts';
import { buildScalable } from './scalable.ts';
import { buildTradeRepublic } from './trade-republic.ts';
import { buildRaisin, RAISIN_12, RAISIN_60 } from './raisin.ts';
import { buildTradeRepublicDepot, type DepotFixture } from './trade-republic-depot.ts';
import { buildScalableDepot, type ScalableDepotFixture } from './scalable-depot.ts';
import { buildBaader, type BaaderFixture } from './baader.ts';
import type { Fixture, Variant } from './core.ts';

// Erzeugt alle committeten synthetischen Fixtures. Alle Daten sind erfunden.
// Standard-Ausgabe: packages/core/test/fixtures/statements (relativ zu diesem Skript, also zum Git-Root).
const defaultOut = fileURLToPath(new URL('../../../packages/core/test/fixtures/statements/', import.meta.url));

const VARIANTS: Variant[] = ['ok', 'truncated', 'balance-error'];

// Abrechnungen im neuen und alten Trade-Republic-Layout sowie der Depotübertrag; nur die Variante ok, die übrigen entstehen in den Tests.
const DEPOT_FIXTURES: DepotFixture[] = [
  'kauf-2025-06',
  'verkauf-2025-09',
  'sparplan-2025-06',
  'saveback-2025-07',
  'roundup-2025-07',
  'dividende-2025-07',
  'alt-kauf-2019-03',
  'alt-verkauf-2019-11',
  'alt-dividende-2019-06',
  'alt-uebertrag-2020-01',
  'depotauszug-2020-03',
  'vermoegen-2025-12',
  'zinsen-2025-06',
  'zinsen-2024-04',
];

// Belege der Scalable Capital Bank; nur die Variante ok, die übrigen entstehen in den Tests.
const SCALABLE_DEPOT_FIXTURES: ScalableDepotFixture[] = [
  'abrechnung-sparplan-2025-10',
  'abrechnung-verkauf-2025-11',
  'dividende-2025-09',
  'eingang-2021-12',
  'depotauszug-2025-06',
];

// Belege der Baader Bank (Broker scalable); nur die Variante ok, die übrigen entstehen in den Tests.
const BAADER_FIXTURES: BaaderFixture[] = [
  'baader-kauf-2017-06',
  'baader-storno-2017-06',
  'baader-fusion-2020-11',
  'baader-ausgang-2021-12',
];

// Alle 40 Fixtures; path ist relativ zum Ausgabeordner, ohne Endung.
/** Kompaktes JSON: je Seite ein Kopf, je Item eine Zeile (diff-freundlich, deutlich kleiner als eingerückt). */
export function formatItems(pages: Fixture['pages']): string {
  const blocks = pages.map((page) => {
    const { items, ...head } = page;
    const rows = items.map((item) => JSON.stringify(item)).join(',\n');
    return `${JSON.stringify(head).slice(0, -1)},"items":[\n${rows}\n]}`;
  });
  return `[\n${blocks.join(',\n')}\n]\n`;
}

export async function allFixtures(): Promise<{ path: string; fixture: Fixture }[]> {
  const out: { path: string; fixture: Fixture }[] = [];
  for (const v of VARIANTS) {
    out.push({ path: `comdirect/finanzreport-2025-03-${v}`, fixture: await buildComdirect('march', v) });
  }
  out.push({ path: 'comdirect/finanzreport-2025-04-ok', fixture: await buildComdirect('april', 'ok') });
  out.push({ path: 'comdirect/finanzreport-2025-05-ok', fixture: await buildComdirect('may', 'ok') });
  for (const v of VARIANTS) {
    out.push({ path: `trade-republic/kontoauszug-2025-03-${v}`, fixture: await buildTradeRepublic(v) });
  }
  for (const v of VARIANTS) {
    out.push({ path: `scalable/broker-2025-03-${v}`, fixture: await buildScalable('broker', v) });
  }
  for (const v of VARIANTS) {
    out.push({ path: `scalable/tagesgeld-2025-03-${v}`, fixture: await buildScalable('tagesgeld', v) });
  }
  out.push({ path: 'raisin/einlage-60-ok', fixture: await buildRaisin(RAISIN_60, 'ok') });
  out.push({ path: 'raisin/einlage-60-truncated', fixture: await buildRaisin(RAISIN_60, 'truncated') });
  out.push({ path: 'raisin/einlage-60-term-mismatch', fixture: await buildRaisin(RAISIN_60, 'term-mismatch') });
  out.push({ path: 'raisin/einlage-12-ok', fixture: await buildRaisin(RAISIN_12, 'ok') });
  for (const name of DEPOT_FIXTURES) {
    out.push({ path: `trade-republic/${name}`, fixture: await buildTradeRepublicDepot(name) });
  }
  for (const name of SCALABLE_DEPOT_FIXTURES) {
    out.push({ path: `scalable/${name}`, fixture: await buildScalableDepot(name) });
  }
  for (const name of BAADER_FIXTURES) {
    out.push({ path: `scalable/${name}`, fixture: await buildBaader(name) });
  }
  return out;
}

type Options = { out: string; names: string[] };

function parseArgs(argv: string[]): Options {
  const opts: Options = { out: defaultOut, names: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') {
      const value = argv[++i];
      if (!value) throw new Error('--out braucht einen Ordner');
      opts.out = resolve(value);
    } else if (arg === '--name') {
      const value = argv[++i];
      if (!value) throw new Error('--name braucht einen Namen');
      opts.names.push(value);
    } else {
      throw new Error(`unbekannte Option: ${arg}`);
    }
  }
  return opts;
}

async function main(argv: string[]): Promise<number> {
  const opts = parseArgs(argv);
  const all = await allFixtures();

  // Vor dem Schreiben prüfen: bei einem Fund wird nichts geschrieben.
  if (opts.names.length > 0) {
    const found: string[] = [];
    for (const { path, fixture } of all) {
      for (const leak of findLeaks(fixture.pages, { names: opts.names, replacements: [] })) {
        found.push(`${path}: Seite ${leak.page}: ${leak.kind} "${leak.text}"`);
      }
    }
    if (found.length > 0) {
      console.error(`Leck gefunden, nichts geschrieben:\n${found.join('\n')}`);
      return 2;
    }
  }

  for (const { path, fixture } of all) {
    const base = join(opts.out, path);
    await mkdir(dirname(base), { recursive: true });
    await writeFile(`${base}.pdf`, fixture.pdf);
    await writeFile(`${base}.items.json`, formatItems(fixture.pages));
    await writeFile(`${base}.layout.txt`, fixture.layout);
  }
  console.log(`${all.length} Fixtures nach ${opts.out} geschrieben`);
  return 0;
}

// Nur beim direkten Start schreiben, Import hat keine Nebenwirkungen.
if (process.argv[1] === import.meta.filename) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
