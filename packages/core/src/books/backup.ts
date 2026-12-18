import fs from 'node:fs';
import path from 'node:path';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function timestamp(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}` +
    `-${pad(date.getUTCMilliseconds(), 3)}`
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Copies `file` into `backupDir` as `<stem>-<YYYYMMDD-HHmmss-SSS>.mosaix` (UTC)
 * and keeps only the newest `keep` backups of this book (default 10).
 * Returns the path of the new copy.
 */
export function backupFile(
  file: string,
  backupDir: string,
  options: { keep?: number; now?: Date } = {},
): string {
  const keep = options.keep ?? 10;
  const stem = path.basename(file, path.extname(file));
  fs.mkdirSync(backupDir, { recursive: true });

  const target = path.join(backupDir, `${stem}-${timestamp(options.now ?? new Date())}.mosaix`);
  fs.copyFileSync(file, target);

  const pattern = new RegExp(`^${escapeRegExp(stem)}-\\d{8}-\\d{6}-\\d{3}\\.mosaix$`);
  const mine = fs.readdirSync(backupDir).filter((name) => pattern.test(name)).sort();
  for (const name of mine.slice(0, Math.max(0, mine.length - keep))) {
    fs.rmSync(path.join(backupDir, name));
  }
  return target;
}
