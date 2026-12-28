import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AnimatedNumber } from '../../src/renderer/src/ui/AnimatedNumber';

let clock = 0;
let frames = new Map<number, FrameRequestCallback>();
let nextId = 1;

/** Führt alle bis jetzt angemeldeten Frames mit dem Zeitstempel `t` aus. */
function runFrames(t: number) {
  clock = t;
  const pending = [...frames.values()];
  frames = new Map();
  act(() => pending.forEach((cb) => cb(t)));
}

const format = (n: number) => `${n}`;

beforeEach(() => {
  clock = 0;
  frames = new Map();
  nextId = 1;
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextId++;
    frames.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id);
  });
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('zählt bei einem einzelnen Wechsel', () => {
  const { container, rerender } = render(<AnimatedNumber value={100} format={format} />);
  rerender(<AnimatedNumber value={200} format={format} />);

  runFrames(0);
  runFrames(150);
  expect(container.textContent).not.toBe('100');
  expect(container.textContent).not.toBe('200');

  runFrames(300);
  expect(container.textContent).toBe('200');
});

test('springt, wenn der nächste Wert innerhalb von 300 ms kommt', () => {
  const { container, rerender } = render(<AnimatedNumber value={100} format={format} />);
  rerender(<AnimatedNumber value={200} format={format} />);
  runFrames(0);

  clock = 100;
  rerender(<AnimatedNumber value={300} format={format} />);
  expect(container.textContent).toBe('300');
});

test('counts up from `from` on the first render', () => {
  const view = render(<AnimatedNumber value={100} from={0} format={format} />);
  expect(view.container.textContent).toBe('0');
  runFrames(0);
  runFrames(300);
  expect(view.container.textContent).toBe('100');
});

test('shows values at once while instant and on the way out of it', () => {
  const view = render(<AnimatedNumber value={100} format={format} />);
  view.rerender(<AnimatedNumber value={10} instant format={format} />);
  expect(view.container.textContent).toBe('10');
  clock = 1000;
  view.rerender(<AnimatedNumber value={100} instant={false} format={format} />);
  expect(view.container.textContent).toBe('100');
});
