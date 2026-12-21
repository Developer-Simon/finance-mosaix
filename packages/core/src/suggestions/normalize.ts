// Zahlungsdienste, die vor dem Händler stehen.
const PREFIX = /^\s*(?:(?:paypal|sumup|sq|zettle|iz)\s*\*|gc\s+re\b)\s*/i;
// Rechtsformen mit Punkten, vor dem Zerlegen in Wörter.
const DOTTED_LEGAL = /(?<![\p{L}\p{N}])(?:e\.\s?v\.|e\.\s?k\.|e\.\s?g\.|s\.\s?a\.(?:\s?r\.\s?l\.)?|b\.\s?v\.)/giu;
const LEGAL = new Set(['GMBH', 'MBH', 'AG', 'SE', 'KG', 'KGAA', 'OHG', 'UG', 'EV', 'EG', 'CO', 'LTD', 'LIMITED', 'INC', 'LLC', 'SARL', 'BV', 'PLC']);
const MONTHS = new Set([
  'JANUAR', 'FEBRUAR', 'MAERZ', 'APRIL', 'MAI', 'JUNI', 'JULI', 'AUGUST', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DEZEMBER',
  'JANUARY', 'FEBRUARY', 'MARCH', 'JUNE', 'JULY', 'OCTOBER', 'DECEMBER',
]);
const UMLAUTS: Record<string, string> = { Ä: 'AE', Ö: 'OE', Ü: 'UE', ß: 'SS', ẞ: 'SS' };

/** Wörter in Vergleichsform: Großschreibung, Umlaute umschrieben, Satzzeichen als Trenner. Entfernt nichts. */
export function foldWords(text: string): string {
  return text.normalize('NFC').toUpperCase()
    .replace(/[ÄÖÜßẞ]/g, (c) => UMLAUTS[c]!)
    .normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Nummern, Datumsteile und Referenzen (mindestens 6 Zeichen mit 2 Ziffern), Rechtsformen und Monate.
function isNoise(word: string): boolean {
  if (/^\d+$/.test(word) || LEGAL.has(word) || MONTHS.has(word)) return true;
  return word.length >= 6 && (word.match(/\d/g)?.length ?? 0) >= 2;
}

const strip = (text: string): string => text.replace(PREFIX, '').replace(DOTTED_LEGAL, ' ');

/** Schlüssel einer Gegenpartei. Leer, wenn nichts Aussagekräftiges übrig bleibt. */
export function normalizeParty(text: string): string {
  return foldWords(strip(text)).split(' ').filter((w) => w !== '' && !isNoise(w)).join(' ');
}

/** Lesbarer Text aus der Gegenpartei; der Originaltext, wenn nichts übrig bleibt. */
export function displayName(text: string): string {
  const words = strip(text).split(/\s+/);
  const kept = words.map((word) => {
    const parts = foldWords(word).split(' ').filter((p) => p !== '');
    // „1&1“ ist ein Name, „03/2025“ nicht.
    return parts.length > 0 && (/\d&\d/.test(word) || !parts.every(isNoise));
  });
  const shown = words
    .filter((word, i) => kept[i] || (word === '&' && kept[i - 1] && kept[i + 1]))
    .map((word) => word.replace(/\p{L}+/gu, (part) =>
      (part.length > 4 && part === part.toUpperCase() ? part[0]! + part.slice(1).toLowerCase() : part)));
  return shown.length > 0 ? shown.join(' ') : text.trim();
}

/** Ganze, zusammenhängende Wörter. Beide Seiten müssen schon in Vergleichsform sein. */
export const containsWords = (haystack: string, needle: string): boolean =>
  needle !== '' && ` ${haystack} `.includes(` ${needle} `);
