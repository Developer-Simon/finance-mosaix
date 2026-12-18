// Monatsnamen wie im Legacy-Importer (legacy/src/finance_mosaix/core/import_transactions.py).
// Umlaute werden vor dem Nachschlagen zu ae/oe/ue/ss normalisiert; "mär" steht zusätzlich
// direkt in der Tabelle, weil die Bindung „Mär 2025“ → 2025-03 verlangt.
const MONTHS: Record<string, number> = {
  januar: 1, jan: 1, january: 1,
  februar: 2, feb: 2, february: 2,
  märz: 3, maerz: 3, marz: 3, mar: 3, mär: 3, march: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  august: 8, aug: 8,
  september: 9, sep: 9,
  oktober: 10, okt: 10, october: 10,
  november: 11, nov: 11,
  dezember: 12, dez: 12, december: 12,
};

function lookupMonth(word: string): number | undefined {
  const lower = word.toLowerCase();
  const folded = lower
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
  return MONTHS[lower] ?? MONTHS[folded];
}

export function parseSheetMonth(name: string): string | null {
  const match = /([A-Za-zÄÖÜäöüß]+)[\s\-_.]+(\d{4})/.exec(name);
  if (!match) return null;
  const [, word = '', year = ''] = match;
  const month = lookupMonth(word);
  if (month === undefined) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function normalizeLabel(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  const quoted = /^["„](.*)["“]$/.exec(t);
  if (quoted) t = (quoted[1] ?? '').trim();
  return t;
}
