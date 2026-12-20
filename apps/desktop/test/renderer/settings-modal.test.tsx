import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Theme } from '../../src/preload/index';
import { SettingsModal } from '../../src/renderer/src/shell/SettingsModal';
import { withThemeTransition } from '../../src/renderer/src/ui/themeTransition';

function bridgeWith(theme: Theme = 'system') {
  return {
    getSettings: vi.fn(async () => ({ theme, dataDir: '/x' })),
    setTheme: vi.fn(async (_theme: Theme) => {}),
  };
}

function setViewTransition(fn: unknown) {
  Object.defineProperty(document, 'startViewTransition', { value: fn, configurable: true, writable: true });
}

function stubMatchMedia(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('reduce'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'startViewTransition');
});

test('zeigt beim Öffnen das gespeicherte Theme gewählt', async () => {
  const bridge = bridgeWith('dark');
  render(<SettingsModal open onClose={vi.fn()} bridge={bridge} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Dunkel' }).getAttribute('aria-pressed')).toBe('true'));
  expect(screen.getByRole('button', { name: 'Hell' }).getAttribute('aria-pressed')).toBe('false');
});

test('ein Klick auf „Hell“ ruft setTheme(light) auf und zeigt die Wahl sofort', async () => {
  const bridge = bridgeWith('system');
  render(<SettingsModal open onClose={vi.fn()} bridge={bridge} />);
  fireEvent.click(screen.getByRole('button', { name: 'Hell' }));
  expect(screen.getByRole('button', { name: 'Hell' }).getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect(bridge.setTheme).toHaveBeenCalledWith('light'));
  expect(bridge.setTheme).toHaveBeenCalledOnce();
});

test('bei Fehler von setTheme kehrt die Anzeige zur vorherigen Wahl zurück', async () => {
  const bridge = bridgeWith('dark');
  bridge.setTheme.mockRejectedValueOnce(new Error('ipc down'));
  render(<SettingsModal open onClose={vi.fn()} bridge={bridge} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Dunkel' }).getAttribute('aria-pressed')).toBe('true'));
  fireEvent.click(screen.getByRole('button', { name: 'Hell' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Dunkel' }).getAttribute('aria-pressed')).toBe('true'));
});

test('ein Fehler von getSettings führt zu keinem unbehandelten Promise-Fehler', async () => {
  const bridge = bridgeWith();
  bridge.getSettings.mockRejectedValueOnce(new Error('ipc down'));
  render(<SettingsModal open onClose={vi.fn()} bridge={bridge} />);
  await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
  expect(screen.getByRole('button', { name: 'System' }).getAttribute('aria-pressed')).toBe('true');
});

test('die Felder der externen Datenbank sind deaktiviert', () => {
  render(<SettingsModal open onClose={vi.fn()} bridge={bridgeWith()} />);
  const server = screen.getByLabelText('Server-Adresse') as HTMLInputElement;
  const key = screen.getByLabelText('Zugangsschlüssel') as HTMLInputElement;
  expect(server.closest('fieldset')?.disabled).toBe(true);
  expect(key.closest('fieldset')?.disabled).toBe(true);
  expect(key.type).toBe('password');
});

test('withThemeTransition ohne startViewTransition ruft apply genau einmal auf', async () => {
  const apply = vi.fn(async () => {});
  await withThemeTransition(apply);
  expect(apply).toHaveBeenCalledOnce();
});

test('withThemeTransition startet bei erlaubter Bewegung die Ansichtsübergang', async () => {
  stubMatchMedia(false);
  const start = vi.fn((cb: () => Promise<void>) => {
    const done = cb();
    return { updateCallbackDone: done, finished: done };
  });
  setViewTransition(start);
  const apply = vi.fn(async () => {});
  await withThemeTransition(apply);
  expect(start).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledOnce();
});

test('withThemeTransition ruft bei reduzierter Bewegung startViewTransition nicht auf', async () => {
  stubMatchMedia(true);
  const start = vi.fn();
  setViewTransition(start);
  const apply = vi.fn(async () => {});
  await withThemeTransition(apply);
  expect(start).not.toHaveBeenCalled();
  expect(apply).toHaveBeenCalledOnce();
});

test('ein change-Ereignis während apply geht nicht verloren, der Übergang hängt nicht 300 ms', async () => {
  vi.useFakeTimers();
  try {
    const listeners: Array<() => void> = [];
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_type: string, fn: () => void) => listeners.push(fn),
      removeEventListener: vi.fn(),
    }));
    setViewTransition(vi.fn((cb: () => Promise<void>) => {
      const done = cb();
      return { updateCallbackDone: done, finished: done };
    }));
    let finished = false;
    const apply = vi.fn(async () => {
      listeners.forEach((fn) => fn());
    });
    const run = withThemeTransition(apply).then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(apply).toHaveBeenCalledOnce();
    expect(finished).toBe(true);
    await run;
  } finally {
    vi.useRealTimers();
  }
});

test('ein Fehler von apply kommt beim Aufrufer an und bleibt nicht unbehandelt', async () => {
  stubMatchMedia(false);
  setViewTransition(vi.fn((cb: () => Promise<void>) => {
    const done = cb();
    return { updateCallbackDone: done, finished: done };
  }));
  await expect(withThemeTransition(async () => { throw new Error('ipc down'); })).rejects.toThrow('ipc down');
});

test('der Pfad steht in einem bdi mit dir=ltr, damit der Schrägstrich vorn bleibt', async () => {
  render(<SettingsModal open onClose={vi.fn()} bridge={bridgeWith()} />);
  const path = await screen.findByTitle('/x');
  const bdi = path.querySelector('bdi');
  expect(bdi?.textContent).toBe('/x');
  expect(bdi?.getAttribute('dir')).toBe('ltr');
});
