import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { CombineBlock, InterestChoice, SeparateState } from '@mosaix/core';
import { RowMenu } from '../../src/renderer/src/ledger/RowMenu';
import { mkTx } from './fixtures';

const a = mkTx({ id: 1, accountId: 1, lines: [{ amountCents: -500 }] });
const b = mkTx({ id: 2, accountId: 1, lines: [{ amountCents: -250 }] });

type Answer = { combine: CombineBlock | null; separate: SeparateState };

function renderMenu(over: {
  check?: (ids: number[]) => Promise<Answer>;
  targets?: typeof a[];
  at?: { x: number; y: number } | null;
} = {}) {
  const props = {
    onSplit: vi.fn(),
    onOps: vi.fn(),
    onCombine: vi.fn(),
    onSeparate: vi.fn(),
    onMergeDuplicate: vi.fn(),
    onClose: vi.fn(),
  };
  const check = over.check ?? vi.fn(async (): Promise<Answer> => ({ combine: null, separate: 'hidden' }));
  const view = (at: { x: number; y: number } | null, targets: typeof a[]) => (
    <RowMenu
      at={at}
      targets={targets}
      month="2026-06"
      check={check}
      {...props}
    />
  );
  const targets = over.targets ?? [a, b];
  const result = render(view(over.at === undefined ? { x: 10, y: 10 } : over.at, targets));
  return { ...props, check, unmount: result.unmount, rerender: (at: { x: number; y: number } | null) => result.rerender(view(at, targets)) };
}

describe('row menu combine', () => {
  test('combine is offered for two bookings and passes both', async () => {
    const { check, onCombine } = renderMenu();
    expect(check).toHaveBeenCalledWith([1, 2]);
    const item = await screen.findByRole('menuitem', { name: 'Zusammenrechnen' });
    await waitFor(() => expect((item as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(item);
    expect(onCombine).toHaveBeenCalledWith([a, b]);
  });

  test('a blocked combine is disabled and names the reason', async () => {
    renderMenu({ check: async () => ({ combine: 'account', separate: 'hidden' }) });
    const item = await screen.findByRole('menuitem', { name: /Zusammenrechnen.*Nur bei gleichem Konto/ });
    await waitFor(() => expect((item as HTMLButtonElement).disabled).toBe(true));
  });

  test('separate appears only for combined bookings', async () => {
    const first = renderMenu({ check: async () => ({ combine: null, separate: 'hidden' }) });
    await screen.findByRole('menuitem', { name: 'Zusammenrechnen' });
    expect(screen.queryByRole('menuitem', { name: 'Trennen' })).toBeNull();
    first.unmount();

    const { onSeparate: onSeparateSingle } = renderMenu({ check: async () => ({ combine: null, separate: 'ready' }), targets: [a] });
    const separate = await screen.findByRole('menuitem', { name: 'Trennen' });
    await waitFor(() => expect((separate as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(separate);
    expect(onSeparateSingle).toHaveBeenCalledWith(a);
  });

  test('a late answer for a closed menu is ignored', async () => {
    let answerFirst: (value: Answer) => void = () => undefined;
    const first = new Promise<Answer>((resolve) => { answerFirst = resolve; });
    const check = vi.fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({ combine: 'month', separate: 'hidden' });
    const { rerender } = renderMenu({ check });

    rerender(null);
    rerender({ x: 10, y: 10 });
    await screen.findByRole('menuitem', { name: /Nur im selben Monat/ });

    answerFirst({ combine: null, separate: 'ready' });
    await Promise.resolve();
    expect(screen.queryByRole('menuitem', { name: 'Trennen' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /Zusammenrechnen.*Nur im selben Monat/ })).toBeTruthy();
  });

  test('arrow keys reach combine', async () => {
    renderMenu();
    const combine = await screen.findByRole('menuitem', { name: 'Zusammenrechnen' });
    await waitFor(() => expect((combine as HTMLButtonElement).disabled).toBe(false));
    const duplicate = screen.getByRole('menuitem', { name: 'Duplizieren' });
    duplicate.focus();
    fireEvent.keyDown(duplicate, { key: 'ArrowUp' });
    const merge = screen.getByRole('menuitem', { name: 'Als doppelt zusammenführen …' });
    expect(document.activeElement).toBe(merge);
    fireEvent.keyDown(merge, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(combine);
  });

  test('separate gives the focus back', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { onSeparate } = renderMenu({ check: async () => ({ combine: null, separate: 'ready' }), targets: [a] });
    const separate = await screen.findByRole('menuitem', { name: 'Trennen' });
    await waitFor(() => expect((separate as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(separate);
    expect(onSeparate).toHaveBeenCalledWith(a);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  test('the menu is placed again when the answer arrives', async () => {
    let height = 100;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ width: 196, height, top: 0, left: 0, right: 196, bottom: height, x: 0, y: 0, toJSON() { return {}; } }) as DOMRect,
    );
    try {
      let answerLater: (value: Answer) => void = () => undefined;
      const check = vi.fn(() => new Promise<Answer>((resolve) => { answerLater = resolve; }));
      renderMenu({ check, at: { x: 10, y: 740 } });
      const menu = () => document.querySelector<HTMLElement>('[role="menu"]')!;
      await waitFor(() => expect(menu().style.top).toBe(`${window.innerHeight - 100 - 8}px`));

      height = 200;
      await act(async () => answerLater({ combine: 'month', separate: 'hidden' }));
      await waitFor(() => expect(menu().style.top).toBe(`${window.innerHeight - 200 - 8}px`));
    } finally {
      spy.mockRestore();
    }
  });
});

describe('row menu merge duplicate', () => {
  const c = mkTx({ id: 3, accountId: 1, lines: [{ amountCents: -250 }] });

  test('is offered for one and two bookings, even when combining is blocked', async () => {
    for (const targets of [[a], [a, b]]) {
      const { onMergeDuplicate, onClose, unmount } = renderMenu({ targets, check: async () => ({ combine: 'account', separate: 'hidden' }) });
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Als doppelt zusammenführen …' }));
      expect(onMergeDuplicate).toHaveBeenCalledWith(targets);
      expect(onClose).toHaveBeenCalled();
      unmount();
    }
  });

  test('is blocked with a reason for three bookings', async () => {
    renderMenu({ targets: [a, b, c] });
    const item = await screen.findByRole('menuitem', { name: /Als doppelt zusammenführen.*Höchstens zwei Buchungen markieren/ });
    expect((item as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('row menu interest', () => {
  const accounts = [{ id: 10, name: 'TR Verrechnung' }, { id: 11, name: 'Tagesgeld' }];

  function renderInterest(choice: InterestChoice) {
    const props = {
      onSplit: vi.fn(),
      onOps: vi.fn(),
      onCombine: vi.fn(),
      onSeparate: vi.fn(),
      onMergeDuplicate: vi.fn(),
      onClose: vi.fn(),
      onInterest: vi.fn(),
    };
    const interestChoice = vi.fn(async (): Promise<InterestChoice> => choice);
    render(
      <RowMenu
        at={{ x: 10, y: 10 }}
        targets={[a]}
        month="2026-06"
        check={async (): Promise<Answer> => ({ combine: null, separate: 'hidden' })}
        interestChoice={interestChoice}
        {...props}
      />,
    );
    return { ...props, interestChoice };
  }

  test('Zinsen zuordnen führt zu den Konten und wählt das angeklickte', async () => {
    const { onInterest, interestChoice } = renderInterest({ allowed: true, mark: null, accounts });
    expect(interestChoice).toHaveBeenCalledWith(1);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Zinsen zuordnen …' }));
    expect(screen.getByRole('menuitemradio', { name: 'Automatisch erkennen' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: 'Kein Zins' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Zins: Tagesgeld' }));
    expect(onInterest).toHaveBeenCalledWith(1, 11);
  });

  test('die aktuelle Wahl ist markiert, auch „Kein Zins“', async () => {
    renderInterest({ allowed: true, mark: 'none', accounts });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Zinsen zuordnen …' }));
    expect(screen.getByRole('menuitemradio', { name: 'Kein Zins' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('menuitemradio', { name: 'Zins: TR Verrechnung' }).getAttribute('aria-checked')).toBe('false');
  });

  test('Kein Zins wählt den Zustand none', async () => {
    const { onInterest } = renderInterest({ allowed: true, mark: null, accounts });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Zinsen zuordnen …' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Kein Zins' }));
    expect(onInterest).toHaveBeenCalledWith(1, 'none');
  });

  test('ohne erlaubte Zuordnung fehlt der Eintrag', async () => {
    const { interestChoice } = renderInterest({ allowed: false, mark: null, accounts });
    await waitFor(() => expect(interestChoice).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByRole('menuitem', { name: 'Zinsen zuordnen …' })).toBeNull();
  });
});
