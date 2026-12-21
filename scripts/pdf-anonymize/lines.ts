import { scanText, type Context, type Match } from './rules.ts';
import { groupRows } from './layout.ts';
import type { Line, PageText, TextItem } from './types.ts';

const isSpace = (item: TextItem): boolean => item.str.trim() === '';

// Trenner zwischen zwei aufeinanderfolgenden Items einer Zeile.
function separator(prev: TextItem, next: TextItem): string {
  if (isSpace(prev) || isSpace(next)) return '';
  const gap = next.x - (prev.x + prev.width);
  if (gap <= 0.5) return '';
  return gap < 1.5 * next.fontSize ? ' ' : '\t';
}

// Zeilen wie in groupRows; Items nach x sortiert, mit Text und Offset je Item.
export function groupLines(page: PageText, pageNo: number): Line[] {
  return groupRows(page.items).map((row) => {
    const items = [...row].sort((a, b) => a.x - b.x);
    let text = '';
    const starts: number[] = [];
    items.forEach((item, i) => {
      if (i > 0) text += separator(items[i - 1]!, item);
      starts.push(text.length);
      text += isSpace(item) ? (item.width > 1.5 * item.fontSize ? '\t' : ' ') : item.str;
    });
    return { page: pageNo, items, text, starts };
  });
}

// Ersetzt je Item den Teil, der in einem Treffer liegt. Längengleiche Treffer werden zeichenweise verteilt,
// andere setzen den ganzen Ersatz ins erste überdeckte Item.
export function anonymizeLine(line: Line, ctx: Context, overrides?: Map<number, number>): TextItem[] {
  const matches: Match[] = scanText(line.text, ctx, overrides);
  if (matches.length === 0) return line.items;
  return line.items.map((item, i) => {
    if (isSpace(item)) return item;
    const s = line.starts[i]!;
    let str = '';
    for (let p = s; p < s + item.str.length; p++) {
      const m = matches.find((x) => p >= x.start && p < x.end);
      if (m === undefined) str += line.text.charAt(p);
      else if (m.replacement.length === m.end - m.start) str += m.replacement.charAt(p - m.start);
      else if (p === m.start) str += m.replacement;
    }
    return { ...item, str };
  });
}
