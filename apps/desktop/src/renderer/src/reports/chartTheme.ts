import { useEffect, useState } from 'react';

export interface Palette {
  income: string;
  expense: string;
  accent: string;
  warn: string;
  text: string;
  textMuted: string;
  line: string;
  series: string[];
  /** Tagesgeld, aus --liquid. */
  liquid: string;
  /** Festgeld, aus --fixed. */
  fixed: string;
  /** Girokonten, aus --cash. */
  cash: string;
  /** Hintergrund der Karten, aus --surface (Rand zwischen Balken). */
  surface: string;
  /** Depot, aus --depot. */
  depot: string;
  /** Dividenden, aus --dividend. */
  dividend: string;
  /** Vergleichswerte wie Invest, aus --compare. */
  compare: string;
}

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Liest die Diagrammfarben aus den CSS-Variablen (tokens.css). */
export function readPalette(get: (cssVar: string) => string): Palette {
  const read = (name: string) => get(name).trim();
  return {
    income: read('--income'),
    expense: read('--expense'),
    accent: read('--accent'),
    warn: read('--warn'),
    text: read('--text'),
    textMuted: read('--text-2'),
    line: read('--line'),
    series: ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'].map(read),
    liquid: read('--liquid'),
    fixed: read('--fixed'),
    cash: read('--cash'),
    surface: read('--surface'),
    depot: read('--depot'),
    dividend: read('--dividend'),
    compare: read('--compare'),
  };
}

function readCurrent(): Palette {
  const style = getComputedStyle(document.documentElement);
  return readPalette((cssVar) => style.getPropertyValue(cssVar));
}

/** Liefert die Farben des aktiven Schemas und liest neu, wenn sich hell/dunkel ändert. */
export function usePalette(): Palette {
  const [palette, setPalette] = useState(readCurrent);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(DARK_QUERY);
    const update = () => setPalette(readCurrent());
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return palette;
}
