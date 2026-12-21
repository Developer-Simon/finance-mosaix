import type { PageText, TextItem } from './types.ts';

// Zeilen: Items, deren y höchstens fontSize/2 vom Anker der Zeile abweicht. Zeilen y-absteigend.
export function groupRows(items: TextItem[]): TextItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y);
  const rows: { anchorY: number; items: TextItem[] }[] = [];
  for (const item of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.anchorY - item.y) <= item.fontSize / 2) {
      last.items.push(item);
    } else {
      rows.push({ anchorY: item.y, items: [item] });
    }
  }
  return rows.map((r) => r.items);
}

// Spalte = Math.round(x / 5). Überlappende Items werden mit einem Leerzeichen angehängt.
export function toLayoutText(page: PageText): string {
  return groupRows(page.items)
    .map((row) => {
      let line = '';
      for (const item of [...row].sort((a, b) => a.x - b.x)) {
        const col = Math.round(item.x / 5);
        if (line.length < col) line = line.padEnd(col, ' ');
        else if (line.length > 0) line += ' ';
        line += item.str;
      }
      return line;
    })
    .join('\n');
}
