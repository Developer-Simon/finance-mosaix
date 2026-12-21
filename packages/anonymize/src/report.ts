import type { Leak } from './check.ts';
import type { Replacement, Secrets } from './rules.ts';
import type { PageText } from './types.ts';

export function buildReport(
  base: string,
  original: string,
  profileId: string | undefined,
  secrets: Secrets,
  replacements: Replacement[],
  originalPages: PageText[],
  leaks: Leak[],
): string {
  const lines: string[] = [];
  lines.push(
    `Original: ${original}`,
    `Profil: ${profileId ?? 'keins'}`,
    `Bericht: ${base}`,
    `Faktor: ${secrets.factor}`,
    `Jahresverschiebung: ${secrets.yearShift}`,
    '',
  );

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
