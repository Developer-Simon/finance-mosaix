import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { anonymizeStatement } from '@mosaix/anonymize';
import type { ChainStore } from '@mosaix/anonymize/amounts';
import { loadAllow } from '@mosaix/anonymize/allowlist';
import { extractPages } from '@mosaix/anonymize/extract';
import { groupLines } from '@mosaix/anonymize/lines';
import { findProfile, type Profile } from '@mosaix/anonymize/profiles/index';
import type { Secrets } from '@mosaix/anonymize/rules';
import type { Line, PageText } from '@mosaix/anonymize/types';

type Options = {
  inputs: string[];
  names: string[];
  allowFiles: string[];
  out: string | undefined;
  privateDir: string | undefined;
};

type Doc = {
  file: string;
  name: string;
  profile: Profile | undefined;
  sortKey: string;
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

// Kettenspeicher: Hex-Schlüssel -> Cent. Fehlt die Datei, startet die Kette leer.
async function loadChain(file: string): Promise<ChainStore> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw err;
  }
  return new Map(Object.entries(JSON.parse(raw) as Record<string, number>));
}

async function saveChain(file: string, chain: ChainStore): Promise<void> {
  await writeFile(file, JSON.stringify(Object.fromEntries(chain), null, 2), { mode: 0o600 });
  await chmod(file, 0o600);
}

// Erste 8 Hex-Zeichen von HMAC-SHA256(key, 'file:' + Originaldateiname): stabil je Datei, ohne den Namen zu verraten.
function fileHash(key: string, name: string): string {
  return createHmac('sha256', key).update(`file:${name}`).digest('hex').slice(0, 8);
}

function uniqueBase(name: string, used: Set<string>): string {
  let candidate = name;
  for (let n = 2; used.has(candidate); n++) candidate = `${name}-${n}`;
  used.add(candidate);
  return candidate;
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
  const chainFile = join(privateDir, 'balances.json');
  const chain = await loadChain(chainFile);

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

  // Vorlauf: alle Dateien lesen und erkennen, dann in fester Reihenfolge verarbeiten (Kettenspeicher).
  const docs: Doc[] = [];
  for (const file of files) {
    const name = basename(file);
    try {
      const pages: PageText[] = await extractPages(new Uint8Array(await readFile(file)));
      const lines: Line[] = pages.flatMap((page, i) => groupLines(page, i + 1));
      const profile = findProfile(lines);
      docs.push({ file, name, profile, sortKey: profile ? profile.sortKey(lines) : '' });
    } catch (err) {
      errorFound = true;
      console.log(`${name}: ${errorMessage(err)}`);
    }
  }
  docs.sort((a, b) => {
    if (a.profile && b.profile) return a.sortKey.localeCompare(b.sortKey) || a.name.localeCompare(b.name);
    if (a.profile || b.profile) return a.profile ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const usedBases = new Set<string>();
  for (const doc of docs) {
    const base = uniqueBase(`${doc.profile?.id ?? 'auszug'}-${fileHash(secrets.key, doc.name)}`, usedBases);
    try {
      const result = await anonymizeStatement(new Uint8Array(await readFile(doc.file)), {
        names: opts.names,
        allow,
        secrets,
        chain,
        label: base,
        original: doc.name,
      });

      if (!result.ok && result.reason !== 'leak') {
        errorFound = true;
        console.log(`${doc.name}: ${result.reason === 'no-text' ? 'keine Textebene' : 'Datei nicht lesbar'}`);
        continue;
      }
      if (result.profile === undefined) {
        console.log(`${base}: kein Bankprofil, Beträge nur mit Faktor verschleiert (zurückrechenbar)`);
      }

      const reportPath = join(privateDir, `${base}.report.txt`);
      await writeFile(reportPath, result.report);

      if (!result.ok) {
        leakFound = true;
        console.log(`LECK in ${base}: ${result.leaks} Fundstellen, siehe ${reportPath}`);
        continue;
      }

      await writeFile(join(outDir, `${base}.pdf`), result.pdf);
      await writeFile(join(outDir, `${base}.items.json`), JSON.stringify(result.items, null, 2));
      await writeFile(join(outDir, `${base}.layout.txt`), result.layout);
      console.log(
        `${base} (Original: ${doc.name}): ${result.items.length} Seiten, ${result.replacements} Ersetzungen, ohne Leck`,
      );
    } catch (err) {
      errorFound = true;
      console.log(`${doc.name}: ${errorMessage(err)}`);
    }
  }
  await saveChain(chainFile, chain);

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
