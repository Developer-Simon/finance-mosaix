import type { SVGProps } from 'react';

/** Linien-Icons auf 16×16, Farbe über currentColor. Die Navigation übernimmt die Formen aus dem Entwurf. */
const PATHS = {
  ledger: 'M2 3h12M2 8h12M2 13h12',
  balances: 'M2 6l6-4 6 4M3 6v6.5M6.5 6v6.5M9.5 6v6.5M13 6v6.5M2 13.5h12',
  deposits: 'M1.8 13.8h2.4M6.8 13.8h2.4M6.8 11.1h2.4M11.8 13.8h2.4M11.8 11.1h2.4M11.8 8.4h2.4M11.8 5.7h2.4M11.8 3.0h2.4M4.6 1.5a3.1 3.1 0 100 6.2 3.1 3.1 0 000-6.2zM4.6 3.2v1.5l.9.6',
  trend: 'M2 13l4-5 3 3 5-7',
  portfolio: 'M2.5 13.5v-4M6.2 13.5v-7M9.8 13.5v-5M13.5 13.5v-11',
  wealth: 'M2 13.5h12M3.5 13.5V9M8 13.5V3M12.5 13.5V6',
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
  external: 'M7 3.5H3.5a1 1 0 00-1 1v8a1 1 0 001 1h8a1 1 0 001-1V9M9.5 2.5h4v4M13.5 2.5L7.5 8.5',
  income: 'M8 3v9M4.5 8.5L8 12l3.5-3.5M3 14h10',
  expense: 'M8 13V4M4.5 7.5L8 4l3.5 3.5M3 2h10',
  saving: 'M2 12l4-4 3 3 5-6M10 5h4v4',
  transfer: 'M3 5.5h9M9.5 3l2.5 2.5L9.5 8M13 10.5H4M6.5 8L4 10.5 6.5 13',
  rename: 'M3 13h2.5l7-7-2.5-2.5-7 7zM9 4.5l2.5 2.5',
  split: 'M8 14V9L3.5 4.5M8 9l4.5-4.5M3 8V4h4M13 8V4H9',
  combine: 'M2.5 3.5h6M2.5 7.5h6M2.5 11.5h6M10.5 7.5h3M12 6l1.5 1.5L12 9',
  separate: 'M8 2.5v11M5.5 8h-4M3.5 6l-2 2 2 2M10.5 8h4M12.5 6l2 2-2 2',
  duplicate: 'M6 6h8v8H6zM10 6V2H2v8h4',
  calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3',
  gear: 'M6.79 3.15L7.07 1.37L8.93 1.37L9.21 3.15L10.58 3.71L12.03 2.65L13.35 3.97L12.29 5.42L12.85 6.79L14.63 7.07L14.63 8.93L12.85 9.21L12.29 10.58L13.35 12.03L12.03 13.35L10.58 12.29L9.21 12.85L8.93 14.63L7.07 14.63L6.79 12.85L5.42 12.29L3.97 13.35L2.65 12.03L3.71 10.58L3.15 9.21L1.37 8.93L1.37 7.07L3.15 6.79L3.71 5.42L2.65 3.97L3.97 2.65L5.42 3.71zM8 5.8a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4z',
  lock: 'M4.5 7V5a3.5 3.5 0 017 0v2M3.5 7h9v6.5h-9z',
  check: 'M3 8.5l3.5 3.5L13 4.5',
  depot: 'M2 5.5h12v8H2zM5.5 5.5V3h5v2.5M2 9h12M8 8v2',
  wallet: 'M2.5 5.5h10a1.5 1.5 0 011.5 1.5v5.5a1 1 0 01-1 1h-10a1 1 0 01-1-1V5.5zM2.5 5.5L10 2.5v3M10.5 9.5h3',
  link: 'M6.5 9.5l3-3M7 4.5l.8-.8a2.5 2.5 0 013.5 3.5l-.8.8M9 11.5l-.8.8a2.5 2.5 0 01-3.5-3.5l.8-.8',
  unlink: 'M7 4.5l.8-.8a2.5 2.5 0 013.5 3.5l-.8.8M9 11.5l-.8.8a2.5 2.5 0 01-3.5-3.5l.8-.8M5.5 2v2M2 5.5h2M10.5 14v-2M14 10.5h-2',
  ban: 'M8 2a6 6 0 100 12A6 6 0 008 2zM3.8 3.8l8.4 8.4',
  card: 'M2 4.5h12v8H2zM2 7.5h12M4.5 10.5h2',
  coins: 'M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 5v6M6.2 6.6c.4-.7 3.4-.9 3.4.4 0 1.4-3.4.8-3.4 2.2 0 1.2 3 1 3.5.2',
  chart: 'M3 13.5V8M8 13.5V3.5M13 13.5V6',
  bank: 'M2 6l6-4 6 4M3.5 6.5v6M6.5 6.5v6M9.5 6.5v6M12.5 6.5v6M2 13.5h12',
  gift: 'M2.5 5.5h11V8h-11zM3.5 8v5.5h9V8M8 5.5v8M8 5.5C6 5.5 4.5 4.6 5 3.3 5.6 2 8 3 8 5.5c0-2.5 2.4-3.5 3-2.2.5 1.3-1 2.2-3 2.2z',
  approx: 'M3 6c1.7-2 3.3-2 5 0s3.3 2 5 0M3 11c1.7-2 3.3-2 5 0s3.3 2 5 0',
  sparkle: 'M8 2l1.3 3.7L13 7l-3.7 1.3L8 12 6.7 8.3 3 7l3.7-1.3zM12.5 11l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5z',
  alert: 'M8 2.5l6 10.5H2zM8 7v3M8 11.2v.01',
  info: 'M8 2a6 6 0 100 12A6 6 0 008 2zM8 7.2v3.6M8 5.2v.01',
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
  close: 'M4 4l8 8M12 4l-8 8',
  stop: 'M5 5h6v6H5z',
  archive: 'M2 4h12v3H2zM3 7v6.5h10V7M6.5 10h3',
  edit: 'M3 13h2.5l7-7-2.5-2.5-7 7zM9 4.5l2.5 2.5',
  wand: 'M3 13L10 6M9 3l.5 1.5L11 5l-1.5.5L9 7l-.5-1.5L7 5l1.5-.5zM12.5 8l.4 1.1 1.1.4-1.1.4-.4 1.1-.4-1.1L11 9.5l1.1-.4z',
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
