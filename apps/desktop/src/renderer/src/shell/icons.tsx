import type { SVGProps } from 'react';

/** Linien-Icons auf 16×16, Farbe über currentColor. Die Navigation übernimmt die Formen aus dem Entwurf. */
const PATHS = {
  ledger: 'M2 3h12M2 8h12M2 13h12',
  balances: 'M2 6l6-4 6 4M3 6v6.5M6.5 6v6.5M9.5 6v6.5M13 6v6.5M2 13.5h12',
  trend: 'M2 13l4-5 3 3 5-7',
  flow: 'M2 3c6 0 6 4 12 4M2 3c6 0 6 9 12 9',
  import: 'M8 2v8M5 7l3 3 3-3M2 12v2h12v-2',
  export: 'M8 10V2M5 5l3-3 3 3M2 12v2h12v-2',
  categories: 'M2 4h5l1 2h6v7H2z',
  undo: 'M6 3L3 6l3 3M3 6h6a4 4 0 010 8H6',
  redo: 'M10 3l3 3-3 3M13 6H7a4 4 0 000 8h3',
  plus: 'M8 3v10M3 8h10',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4',
  merge: 'M3 3v3a3 3 0 003 3h4M13 3v3a3 3 0 01-3 3M8 9v4M5.5 11.5L8 14l2.5-2.5',
  chevron: 'M6 3.5L10.5 8 6 12.5',
  income: 'M8 3v9M4.5 8.5L8 12l3.5-3.5M3 14h10',
  expense: 'M8 13V4M4.5 7.5L8 4l3.5 3.5M3 2h10',
  saving: 'M2 12l4-4 3 3 5-6M10 5h4v4',
  transfer: 'M3 5.5h9M9.5 3l2.5 2.5L9.5 8M13 10.5H4M6.5 8L4 10.5 6.5 13',
  rename: 'M3 13h2.5l7-7-2.5-2.5-7 7zM9 4.5l2.5 2.5',
  split: 'M8 14V9L3.5 4.5M8 9l4.5-4.5M3 8V4h4M13 8V4H9',
  duplicate: 'M6 6h8v8H6zM10 6V2H2v8h4',
  calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3',
  gear: 'M6.79 3.15L7.07 1.37L8.93 1.37L9.21 3.15L10.58 3.71L12.03 2.65L13.35 3.97L12.29 5.42L12.85 6.79L14.63 7.07L14.63 8.93L12.85 9.21L12.29 10.58L13.35 12.03L12.03 13.35L10.58 12.29L9.21 12.85L8.93 14.63L7.07 14.63L6.79 12.85L5.42 12.29L3.97 13.35L2.65 12.03L3.71 10.58L3.15 9.21L1.37 8.93L1.37 7.07L3.15 6.79L3.71 5.42L2.65 3.97L3.97 2.65L5.42 3.71zM8 5.8a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4z',
  lock: 'M4.5 7V5a3.5 3.5 0 017 0v2M3.5 7h9v6.5h-9z',
} as const;

/** Gefüllte Icons (Übersicht aus dem Entwurf): vier abgerundete 6×6-Kacheln. */
const FILLED = {
  overview: 'M2.5 1h3A1.5 1.5 0 017 2.5v3A1.5 1.5 0 015.5 7h-3A1.5 1.5 0 011 5.5v-3A1.5 1.5 0 012.5 1zM10.5 1h3A1.5 1.5 0 0115 2.5v3A1.5 1.5 0 0113.5 7h-3A1.5 1.5 0 019 5.5v-3A1.5 1.5 0 0110.5 1zM2.5 9h3A1.5 1.5 0 017 10.5v3A1.5 1.5 0 015.5 15h-3A1.5 1.5 0 011 13.5v-3A1.5 1.5 0 012.5 9zM10.5 9h3A1.5 1.5 0 0115 10.5v3A1.5 1.5 0 0113.5 15h-3A1.5 1.5 0 019 13.5v-3A1.5 1.5 0 0110.5 9z',
} as const;

export type IconName = keyof typeof PATHS | keyof typeof FILLED;

export function Icon({ name, ...rest }: { name: IconName } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  if (name in FILLED) {
    return (
      <svg viewBox="0 0 16 16" fill="currentColor" stroke="none" aria-hidden="true" className="icon" {...rest}>
        <path d={FILLED[name as keyof typeof FILLED]} />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="icon"
      {...rest}
    >
      <path d={PATHS[name as keyof typeof PATHS]} />
    </svg>
  );
}
