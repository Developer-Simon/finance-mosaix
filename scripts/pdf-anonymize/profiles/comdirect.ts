import type { AmountRef, BalancePlan, Section } from '../amounts.ts';
import { AMOUNT_RE, DATE_RE } from '../rules.ts';
import type { Line, TextItem } from '../types.ts';
import type { Profile } from './types.ts';

const AMOUNT_PARTS = /^([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(-?)$/;

// Betragstext wie "+1.150,00", "-175,88" oder "175,88-" in Cent mit Vorzeichen.
function centsOf(amount: string): number {
  const m = AMOUNT_PARTS.exec(amount);
  if (m === null) throw new Error(`Betrag nicht lesbar: ${amount}`);
  const [, lead = '', intPart = '', dec = '', trail = ''] = m;
  const abs = Number(intPart.replace(/\./g, '')) * 100 + Number(dec);
  const negative = lead === '-' || lead === '−' || trail === '-';
  return negative ? -abs : abs;
}

// Letzter Betragstreffer eines Textes: Offset im Text und Betrag in Cent.
function lastMatch(text: string): { start: number; cents: number } | undefined {
  const all = [...text.matchAll(AMOUNT_RE)];
  const m = all[all.length - 1];
  if (m === undefined) return undefined;
  return { start: m.index ?? 0, cents: centsOf(m[0]) };
}

// Erste Spalte: Text bis zum ersten Tab, ohne Leerzeichen an den Rändern.
function firstColumn(line: Line): string {
  const tab = line.text.indexOf('\t');
  return (tab === -1 ? line.text : line.text.slice(0, tab)).trim();
}

function startsWithDate(text: string): boolean {
  return [...text.matchAll(DATE_RE)][0]?.index === 0;
}

function findRef(line: Line, lineIndex: number): AmountRef | undefined {
  const m = lastMatch(line.text);
  return m === undefined ? undefined : { line: lineIndex, start: m.start, cents: m.cents };
}

function requireRef(line: Line, lineIndex: number): AmountRef {
  const ref = findRef(line, lineIndex);
  if (ref === undefined) throw new Error(`Betrag fehlt in Zeile: ${line.text}`);
  return ref;
}

// x-Position des Items "Ausgang" in einer Kopfzeile.
function ausgangX(line: Line): number {
  const item = line.items.find((it: TextItem) => it.str.trim() === 'Ausgang');
  if (item === undefined) throw new Error('Kopfzeile ohne Spalte "Ausgang"');
  return item.x;
}

function lastNonBlankIndex(line: Line): number {
  for (let j = line.items.length - 1; j >= 0; j--) {
    if (line.items[j]!.str.trim() !== '') return j;
  }
  return -1;
}

type OpenSection = { account: string; opening: AmountRef; transactions: AmountRef[] };

function plan(lines: Line[]): BalancePlan {
  const sections: Section[] = [];
  const overview: { account: string; ref: AmountRef }[] = [];
  let total: AmountRef | undefined;
  let inOverview = false;
  let axis = 0;
  let headerIndex = -1;
  let open: OpenSection | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const first = firstColumn(line);

    if (first === 'Kontoübersicht') {
      inOverview = true;
      continue;
    }
    if (inOverview) {
      if (first.startsWith('Gesamtsaldo')) {
        total = requireRef(line, i);
        inOverview = false;
      } else {
        const ref = findRef(line, i);
        if (ref !== undefined) overview.push({ account: first, ref });
      }
      continue;
    }

    if (first.startsWith('Buchungstag')) {
      axis = ausgangX(line);
      headerIndex = i;
      continue;
    }

    // Zwischen Kopfzeile und "Alter Saldo" kann eine weitere Zeile stehen (bis zu 3 Zeilen Abstand).
    if (first.startsWith('Alter Saldo') && open === undefined && headerIndex >= 0 && i - headerIndex <= 3) {
      const above = lines[headerIndex - 1];
      if (above === undefined) throw new Error('Abschnitt ohne Kontozeile über der Kopfzeile');
      open = { account: firstColumn(above), opening: requireRef(line, i), transactions: [] };
      headerIndex = -1;
      continue;
    }

    if (first.startsWith('Neuer Saldo')) {
      if (open === undefined) throw new Error('"Neuer Saldo" ohne offenen Abschnitt');
      sections.push({ ...open, closing: requireRef(line, i) });
      open = undefined;
      continue;
    }

    if (open !== undefined && startsWithDate(first)) {
      const j = lastNonBlankIndex(line);
      const item = line.items[j];
      if (item !== undefined && item.x + item.width >= axis) {
        const m = lastMatch(item.str);
        if (m !== undefined) {
          open.transactions.push({ line: i, start: line.starts[j]! + m.start, cents: m.cents });
        }
      }
    }
  }

  if (open !== undefined) throw new Error(`Abschnitt ohne "Neuer Saldo": ${open.account}`);
  return total === undefined ? { sections, overview } : { sections, overview, total };
}

function sortKey(lines: Line[]): string {
  const line = lines.find((l) => firstColumn(l).startsWith('Alter Saldo'));
  const m = line === undefined ? undefined : [...line.text.matchAll(DATE_RE)][0];
  if (m === undefined) return '';
  const dd = m[1] ?? '';
  const mm = m[2] ?? '';
  const yy = m[3] ?? '';
  return `${yy.length === 2 ? `20${yy}` : yy}-${mm}-${dd}`;
}

export const comdirect: Profile = {
  id: 'comdirect',
  detect: (lines) =>
    lines.some((l) => l.text.includes('comdirect')) && lines.some((l) => l.text.includes('Finanzreport')),
  plan,
  sortKey,
};
