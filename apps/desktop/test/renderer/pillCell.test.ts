import { expect, test, vi } from 'vitest';
import { drawPill, hexToRgba, pillColors } from '../../src/renderer/src/ledger/pillCell';

function mockCtx() {
  return {
    fillStyle: '',
    font: '',
    textBaseline: '',
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((s: string) => ({ width: s.length * 7 })),
  };
}

const style = { fill: '#eeeeee', text: '#111111', font: '12px sans-serif' };

test('hexToRgba mixes a hex colour with alpha', () => {
  expect(hexToRgba('#0071e3', 0.14)).toBe('rgba(0,113,227,0.14)');
});

test('drawPill draws an 18px rounded pill and the label', () => {
  const ctx = mockCtx();
  drawPill(ctx as unknown as CanvasRenderingContext2D, { x: 0, y: 0, width: 200, height: 30 }, 'Lebensmittel', style);
  expect(ctx.roundRect).toHaveBeenCalledWith(8, 6, 184, 18, 9);
  expect(ctx.fill).toHaveBeenCalled();
  expect(ctx.fillText).toHaveBeenCalledWith('Lebensmittel', 16, 15);
});

test('drawPill shortens a label that does not fit', () => {
  const ctx = mockCtx();
  drawPill(ctx as unknown as CanvasRenderingContext2D, { x: 0, y: 0, width: 60, height: 30 }, 'Lebensmittel', style);
  const drawn = ctx.fillText.mock.calls[0]?.[0] as string;
  expect(drawn.endsWith('…')).toBe(true);
  expect(ctx.measureText(drawn).width).toBeLessThanOrEqual(60 - 16);
});

test('pillColors derives the colours from the category variable and tokens', () => {
  const vars: Record<string, string> = {
    '--c2': '#5e5ce6', '--text': '#1d1d1f', '--line': 'rgba(0,0,0,.08)', '--warn': '#b25000', '--warn-soft': 'rgba(178,80,0,.12)',
  };
  const css = (v: string) => vars[v] ?? '';
  expect(pillColors({ kind: 'category', colorVar: '--c2' }, css)).toEqual({ fill: 'rgba(94,92,230,0.14)', text: '#1d1d1f' });
  expect(pillColors({ kind: 'split', colorVar: null }, css)).toEqual({ fill: 'rgba(0,0,0,.08)', text: '#1d1d1f' });
  expect(pillColors({ kind: 'missing', colorVar: null }, css)).toEqual({ fill: 'rgba(178,80,0,.12)', text: '#b25000' });
});
