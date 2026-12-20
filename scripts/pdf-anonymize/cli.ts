import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { findLeaks, type Leak } from './check.ts';
import { loadAllow } from './allowlist.ts';
import { extractPages } from './extract.ts';
import { toLayoutText } from './layout.ts';
import { renderPdf } from './render.ts';
import { anonymizeText, type Context, type Replacement, type Secrets } from './rules.ts';
import type { PageText } from './types.ts';

type Options = {
  inputs: string[];
  names: string[];
  allowFiles: string[];
  out: string | undefined;
  privateDir: string | undefined;
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { inputs: [], names: [], allowFiles: [], out: undefined, privateDir: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--name' || arg === '--allow' || arg === '--out' || arg === '--private') {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} braucht einen Wert`);
      if (arg === '--name') opts.names.push(value);
      else if (arg === '--allow') opts.allowFiles.push(value);
      else if (arg === '--out') opts.out = value;
      else opts.privateDir = value;
    } else if (arg.startsWith('--')) {
      throw new Error(`unbekannte Option: ${arg}`);
    } else {
      opts.inputs.push(arg);
    }
  }
  return opts;
}

function gitOut(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function isIgnored(path: string, root: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', path], { cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Ordner werden rekursiv nach *.pdf durchsucht (Schreibweise egal); direkt genannte Dateien bleiben unverändert.
async function collectPdfs(target: string): Promise<string[]> {
  const info = await stat(target);
  if (!info.isDirectory()) return [target];
  const found: string[] = [];
  for (const entry of await readdir(target, { withFileTypes: true })) {
    const full = join(target, entry.name);
    if (entry.isDirectory()) found.push(...(await collectPdfs(full)));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.pdf')) found.push(full);
  }
  return found;
}

async function loadSecrets(file: string): Promise<Secrets> {
  let raw: string | undefined;
  try {
    raw = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (raw !== undefined) {
    try {
      return JSON.parse(raw) as Secrets;
    } catch {
      // Die Meldung enthält absichtlich keinen Dateiinhalt, damit der Schlüssel nicht auf der Konsole landet.
      throw new Error(`secrets.json ist defekt: ${file}`);
    }
  }
  const secrets: Secrets = {
    factor: randomInt(3, 10),
    yearShift: randomInt(2, 7),
    key: randomBytes(32).toString('hex'),
  };
  await writeFile(file, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  return secrets;
}

function uniqueBase(name: string, used: Set<string>): string {
  let candidate = name;
  for (let n = 2; used.has(candidate); n++) candidate = `${name}-${n}`;
  used.add(candidate);
  return candidate;
}

function buildReport(
  base: string,
  secrets: Secrets,
  replacements: Replacement[],
  originalPages: PageText[],
  leaks: Leak[],
): string {
  const lines: string[] = [];
  lines.push(`Bericht: ${base}`, `Faktor: ${secrets.factor}`, `Jahresverschiebung: ${secrets.yearShift}`, '');

  const sorted = [...replacements].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.original.localeCompare(b.original),
  );
  lines.push('Ersetzungen:');
  for (const r of sorted) lines.push(`[${r.kind}] ${r.original} → ${r.replacement}`);

  // Häufigkeit der ersetzten Wörter im Original, als Hilfe für die Positivliste.
  const wanted = new Set(sorted.filter((r) => r.kind === 'word').map((r) => r.original.toLowerCase()));
  const counts = new Map<string, number>();
  for (const page of originalPages) {
    for (const item of page.items) {
      for (const token of item.str.split(/[^\p{L}\p{N}]+/u)) {
        const key = token.toLowerCase();
        if (wanted.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  lines.push('', 'Ersetzte Wörter (Häufigkeit):');
  for (const [word, count] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    lines.push(`${count}\t${word}`);
  }

  lines.push('', `Lecks: ${leaks.length}`);
  for (const l of leaks) lines.push(`${l.kind} Seite ${l.page}: ${l.text}`);
  return lines.join('\n') + '\n';
}

async function main(argv: string[]): Promise<number> {
  const opts = parseArgs(argv);
  if (opts.inputs.length === 0) {
    console.error(
      'Aufruf: node scripts/pdf-anonymize/cli.ts <pdf|ordner>... [--name "<Vorname Nachname>"]... [--allow <datei>] [--out <ordner>] [--private <ordner>]',
    );
    return 1;
  }

  const root = gitOut(['rev-parse', '--show-toplevel']);
  const outDir = opts.out !== undefined ? resolve(opts.out) : join(root, '.docs', 'pdf-samples', 'out');
  const privateDir =
    opts.privateDir !== undefined ? resolve(opts.privateDir) : join(root, '.docs', 'pdf-samples', 'private');
  for (const dir of [outDir, privateDir]) {
    if (!isIgnored(dir, root)) {
      console.error(`Ausgabeordner ist nicht git-ignoriert: ${dir}`);
      return 1;
    }
  }

  await mkdir(privateDir, { recursive: true });
  await mkdir(outDir, { recursive: true });
  const secrets = await loadSecrets(join(privateDir, 'secrets.json'));

  const extra: string[] = [];
  for (const file of opts.allowFiles) extra.push(await readFile(resolve(file), 'utf8'));
  const allow = loadAllow(extra);

  let leakFound = false;
  let errorFound = false;
  const files: string[] = [];
  for (const input of opts.inputs) {
    try {
      files.push(...(await collectPdfs(resolve(input))));
    } catch (err) {
      errorFound = true;
      console.log(`${basename(input)}: ${errorMessage(err)}`);
    }
  }
  files.sort();

  const usedBases = new Set<string>();
  for (const file of files) {
    const base = uniqueBase(basename(file).replace(/\.pdf$/i, ''), usedBases);
    try {
      const pages = await extractPages(file);
      const ctx: Context = { secrets, allow, log: new Map() };
      const anon: PageText[] = pages.map((page) => ({
        width: page.width,
        height: page.height,
        items: page.items.map((item) => ({ ...item, str: anonymizeText(item.str, ctx) })),
      }));
      const pdf = await renderPdf(anon);

      // Die Ausgabe wird aus Sicherheitsgründen erneut gelesen; die Zwischendatei liegt im git-ignorierten Privatordner.
      const recheck = join(privateDir, `${base}.recheck.pdf`);
      await writeFile(recheck, pdf);
      let leaks: Leak[];
      try {
        const reread = await extractPages(recheck);
        leaks = findLeaks(reread, { names: opts.names, replacements: [...ctx.log.values()] });
      } finally {
        await rm(recheck, { force: true });
      }

      const reportPath = join(privateDir, `${base}.report.txt`);
      await writeFile(reportPath, buildReport(base, secrets, [...ctx.log.values()], pages, leaks));

      if (leaks.length > 0) {
        leakFound = true;
        console.log(`LECK in ${base}: ${leaks.length} Fundstellen, siehe ${reportPath}`);
        continue;
      }

      await writeFile(join(outDir, `${base}.pdf`), pdf);
      await writeFile(join(outDir, `${base}.items.json`), JSON.stringify(anon, null, 2));
      await writeFile(join(outDir, `${base}.layout.txt`), anon.map((page) => toLayoutText(page)).join('\f\n'));
      console.log(`${base}: ${pages.length} Seiten, ${ctx.log.size} Ersetzungen, ohne Leck`);
    } catch (err) {
      errorFound = true;
      console.log(`${base}: ${errorMessage(err)}`);
    }
  }

  if (leakFound) return 2;
  if (errorFound) return 1;
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(errorMessage(err));
    process.exitCode = 1;
  },
);
