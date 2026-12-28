import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { PriceField, changedPrice } from '../../src/renderer/src/portfolio/PriceField';
import { usePriceQueue } from '../../src/renderer/src/portfolio/usePriceQueue';
import { setLocale } from '../../src/renderer/src/i18n';

function field(over: Partial<{ initial: string; onCommit: () => void; onCancel: () => void }> = {}) {
  const onCommit = over.onCommit ?? vi.fn();
  const onCancel = over.onCancel ?? vi.fn();
  render(
    <PriceField initial={over.initial ?? '1,5'} placeholder="0,00" label="Kurs" onCommit={onCommit} onCancel={onCancel} />,
  );
  return { input: screen.getByRole('textbox', { name: 'Kurs' }), onCommit, onCancel };
}

describe('Kursfeld: Tastatur', () => {
  test('Enter speichert und geht eine Zeile weiter', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field();
    await user.click(input);
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('1,5', 1);
  });

  test('Tab geht eine Zeile weiter', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field({ initial: '2' });
    await user.click(input);
    await user.keyboard('{Tab}');
    expect(onCommit).toHaveBeenCalledWith('2', 1);
  });

  test('Umschalt+Tab geht eine Zeile zurück', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field({ initial: '3' });
    await user.click(input);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(onCommit).toHaveBeenCalledWith('3', -1);
  });

  test('Escape verwirft ohne Speichern', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field();
    await user.click(input);
    await user.clear(input);
    await user.type(input, '99');
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  test('ein Ausdruck wie =214,76/95 wird unverändert übergeben', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field({ initial: '' });
    await user.click(input);
    await user.type(input, '=214,76/95');
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('=214,76/95', 1);
    expect(screen.queryByText('Bitte einen Kurs über 0 eingeben')).toBeNull();
  });

  test('leer übergeben, damit ein vorhandener Kurs gelöscht werden kann', async () => {
    const user = userEvent.setup();
    const { input, onCommit } = field();
    await user.click(input);
    await user.clear(input);
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith('', 1);
    expect(changedPrice('1,5', '')).toBe('');
    expect(changedPrice('', '')).toBeNull();
  });

  test('unverändert wird nicht gespeichert', () => {
    expect(changedPrice('1,5', '1,5')).toBeNull();
    expect(changedPrice('1,5', ' 1,5 ')).toBeNull();
    expect(changedPrice('1,5', '2')).toBe('2');
  });

  test('ungültig bleibt mit Fokus, markiert und mit Meldung', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field();
    await user.click(input);
    await user.clear(input);
    await user.type(input, '0');
    await user.keyboard('{Enter}');
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Bitte einen Kurs über 0 eingeben')).not.toBeNull();
  });

  test('Klick woandershin verwirft Ungültiges', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field();
    await user.click(input);
    await user.clear(input);
    await user.type(input, 'abc');
    await user.click(document.body);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  test('Klick woandershin speichert Gültiges', async () => {
    const user = userEvent.setup();
    const { input, onCommit, onCancel } = field({ initial: '4' });
    await user.click(input);
    await user.clear(input);
    await user.type(input, '5');
    await user.click(document.body);
    expect(onCommit).toHaveBeenCalledWith('5', 0);
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('Warteschlange für Kurse', () => {
  test('fast entry keeps every price while the server is slow', async () => {
    const calls: Array<[number, string, string]> = [];
    const resolvers: Array<() => void> = [];
    const save = vi.fn(
      (id: number, month: string, input: string) =>
        new Promise<void>((resolve) => {
          calls.push([id, month, input]);
          resolvers.push(resolve);
        }),
    );
    const { result } = renderHook(() => usePriceQueue(save));

    await act(async () => {
      result.current.enqueue(1, '2026-03', '10');
      result.current.enqueue(2, '2026-03', '20');
      result.current.enqueue(3, '2026-03', '30');
    });

    expect(calls).toEqual([[1, '2026-03', '10']]);
    expect([...result.current.pending.entries()]).toEqual([
      [1, '10'],
      [2, '20'],
      [3, '30'],
    ]);

    await act(async () => {
      resolvers[0]!();
    });
    expect(calls.map((c) => c[0])).toEqual([1, 2]);

    await act(async () => {
      resolvers[1]!();
    });
    await act(async () => {
      resolvers[2]!();
    });
    expect(calls.map((c) => c[0])).toEqual([1, 2, 3]);
    expect(result.current.pending.size).toBe(0);
  });

  test('a refused price shows its error on its own row', async () => {
    const save = vi.fn(async (id: number) => {
      if (id === 2) throw new Error('Price rejected');
    });
    const { result } = renderHook(() => usePriceQueue(save));

    act(() => {
      result.current.enqueue(1, '2026-03', '10');
      result.current.enqueue(2, '2026-03', '0');
      result.current.enqueue(3, '2026-03', '30');
    });
    await act(async () => {});

    expect(result.current.errors.get(2)).toBe('Price rejected');
    expect(result.current.errors.has(1)).toBe(false);
    expect(result.current.errors.has(3)).toBe(false);
    expect(result.current.pending.has(2)).toBe(false);
    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenLastCalledWith(3, '2026-03', '30');
  });
});

describe('Kurse in englischer Oberfläche', () => {
  test('ein Kurs mit Komma wird unverändert übernommen', async () => {
    setLocale('en');
    try {
      const user = userEvent.setup();
      const { input, onCommit } = field({ initial: '1234,5' });
      await user.click(input);
      await user.keyboard('{Enter}');
      expect(onCommit).toHaveBeenCalledWith('1234,5', 1);
      expect(changedPrice('1234,5', '1234,5')).toBeNull();
    } finally {
      setLocale('de');
    }
  });
});
