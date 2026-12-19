export interface PillRect { x: number; y: number; width: number; height: number }
export interface PillStyle { fill: string; text: string; font: string }
export interface PillInput { kind: 'category' | 'split' | 'missing'; colorVar: string | null }

const PILL_HEIGHT = 18;
const PILL_RADIUS = 9;
const PILL_INSET = 8;
const PILL_PADDING = 8;
const CATEGORY_TINT = 0.14;

/** `#rrggbb` mit Deckkraft als `rgba(...)`. */
export function hexToRgba(hex: string, alpha: number): string {
  const value = hex.trim().replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Füllung und Textfarbe einer Pille aus den CSS-Variablen des Designs. */
export function pillColors(pill: PillInput, css: (name: string) => string): { fill: string; text: string } {
  if (pill.kind === 'category') {
    return { fill: hexToRgba(css(pill.colorVar ?? '--line'), CATEGORY_TINT), text: css('--text') };
  }
  if (pill.kind === 'split') return { fill: css('--line'), text: css('--text') };
  return { fill: css('--warn-soft'), text: css('--warn') };
}

/** Zeichnet eine Pille in `rect`; ein zu langes Label endet mit „…“. */
export function drawPill(ctx: CanvasRenderingContext2D, rect: PillRect, label: string, style: PillStyle): void {
  const y = rect.y + (rect.height - PILL_HEIGHT) / 2;
  const x = rect.x + PILL_INSET;
  const width = rect.width - PILL_INSET * 2;
  const maxTextWidth = width - PILL_PADDING * 2;

  ctx.font = style.font;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = style.fill;
  ctx.beginPath();
  ctx.roundRect(x, y, width, PILL_HEIGHT, PILL_RADIUS);
  ctx.fill();

  let text = label;
  if (ctx.measureText(text).width > maxTextWidth) {
    let end = text.length;
    while (end > 0 && ctx.measureText(text.slice(0, end) + '…').width > maxTextWidth) end--;
    text = text.slice(0, end) + '…';
  }
  ctx.fillStyle = style.text;
  ctx.fillText(text, x + PILL_PADDING, y + PILL_HEIGHT / 2);
}
