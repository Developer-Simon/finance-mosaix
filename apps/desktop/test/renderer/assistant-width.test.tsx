import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { clampWidth, DEFAULT_WIDTH, readWidth, writeWidth } from '../../src/renderer/src/assistant/width';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

vi.mock('../../src/renderer/src/reports/OverviewScreen', () => ({ OverviewScreen: () => null }));

const KEY = 'mosaix.assistantWidth';
const pending = () => new Promise<never>(() => {});
const api = {
  ledger: () => ({ categories: async () => [] }),
  reports: () => ({ overview: pending, flow: pending }),
  assistant: () => ({ view: pending }),
} as unknown as Api;

function setWindowWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

function open() {
  const view = render(<AppShell bookName="Privat" bookId="privat" bookEncrypted={false} api={api} bookSwitcher={null} />);
  fireEvent.click(screen.getByRole('button', { name: 'Assistent' }), { detail: 1 });
  const handle = screen.getByRole('separator', { name: 'Breite ändern' });
  const win = view.container.querySelector<HTMLElement>('.window')!;
  return { handle, win };
}

const now = (handle: HTMLElement) => Number(handle.getAttribute('aria-valuenow'));
const shown = (win: HTMLElement) => win.style.getPropertyValue('--assistant-width');

beforeEach(() => {
  localStorage.clear();
  setWindowWidth(1400);
});
afterEach(() => vi.restoreAllMocks());

test.each([
  [640, 1200, 500],
  [640, 1400, 640],
  [100, 1400, 320],
  [640, 900, 640],
  [640, 340, 320],
  [640, 1060, 640],
  [640, 1061, 361],
])('clampWidth(%i, %i) ist %i', (wanted, windowWidth, expected) => {
  expect(clampWidth(wanted, windowWidth)).toBe(expected);
});

test.each([['', DEFAULT_WIDTH], ['breit', DEFAULT_WIDTH], ['NaN', DEFAULT_WIDTH], ['Infinity', DEFAULT_WIDTH], ['500', 500], ['9000', 640], ['1', 320]])(
  'gespeicherter Wert „%s“ ergibt %i',
  (saved, expected) => {
    localStorage.setItem(KEY, saved);
    expect(readWidth()).toBe(expected);
  },
);

test('ohne Speicher gilt die Vorgabe, Schreibfehler werden geschluckt', () => {
  expect(readWidth()).toBe(372);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('gesperrt'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('voll'); });
  expect(readWidth()).toBe(372);
  expect(() => writeWidth(400)).not.toThrow();
});

test('der Griff nennt Ausrichtung und Grenzen, die Breite steht an .window', () => {
  const { handle, win } = open();
  expect(handle.getAttribute('aria-orientation')).toBe('vertical');
  expect(handle.getAttribute('aria-valuemin')).toBe('320');
  expect(handle.getAttribute('aria-valuemax')).toBe('640');
  expect(handle.tabIndex).toBe(0);
  expect(now(handle)).toBe(372);
  expect(shown(win)).toBe('372px');
});

test('Pfeiltasten und Doppelklick ändern Breite und Speicher', () => {
  const { handle, win } = open();
  fireEvent.keyDown(handle, { key: 'ArrowLeft' });
  expect(now(handle)).toBe(388);
  expect(shown(win)).toBe('388px');
  expect(localStorage.getItem(KEY)).toBe('388');
  fireEvent.keyDown(handle, { key: 'ArrowRight' });
  fireEvent.keyDown(handle, { key: 'ArrowRight' });
  expect(now(handle)).toBe(356);
  expect(localStorage.getItem(KEY)).toBe('356');
  fireEvent.doubleClick(handle);
  expect(now(handle)).toBe(372);
  expect(localStorage.getItem(KEY)).toBe('372');
});

test('Pfeiltasten mit Zusatztaste bleiben den Kürzeln', () => {
  const { handle } = open();
  fireEvent.keyDown(handle, { key: 'ArrowLeft', altKey: true });
  expect(now(handle)).toBe(372);
});

test('die gewünschte Breite bleibt gespeichert, nur die Anzeige wird begrenzt', () => {
  localStorage.setItem(KEY, '640');
  setWindowWidth(1200);
  const { handle, win } = open();
  expect(now(handle)).toBe(500);
  expect(handle.getAttribute('aria-valuemax')).toBe('500');
  // Am Anschlag und beim bloßen Anfassen bleibt der Wunsch stehen.
  fireEvent.keyDown(handle, { key: 'ArrowLeft' });
  fireEvent.pointerDown(handle, { pointerId: 1, clientX: 700 });
  fireEvent.lostPointerCapture(handle, { pointerId: 1 });
  expect(localStorage.getItem(KEY)).toBe('640');
  setWindowWidth(1400);
  fireEvent(window, new Event('resize'));
  expect(now(handle)).toBe(640);
  expect(shown(win)).toBe('640px');
});

test('Ziehen folgt dem Zeiger ohne Übergang und speichert beim Loslassen', () => {
  const { handle, win } = open();
  fireEvent.pointerDown(handle, { pointerId: 1, clientX: 1030 });
  expect(win.classList.contains('assistant-resizing')).toBe(true);
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 930 });
  expect(now(handle)).toBe(472);
  expect(localStorage.getItem(KEY)).toBeNull();
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100 });
  expect(now(handle)).toBe(640);
  fireEvent.lostPointerCapture(handle, { pointerId: 1 });
  expect(win.classList.contains('assistant-resizing')).toBe(false);
  expect(localStorage.getItem(KEY)).toBe('640');
  // Ohne Ziehen ändert eine Zeigerbewegung nichts.
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 1000 });
  expect(now(handle)).toBe(640);
});

test('die rechte Maustaste zieht nicht', () => {
  const { handle, win } = open();
  fireEvent.pointerDown(handle, { pointerId: 1, clientX: 1030, button: 2 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 930 });
  expect(now(handle)).toBe(372);
  expect(win.classList.contains('assistant-resizing')).toBe(false);
});
