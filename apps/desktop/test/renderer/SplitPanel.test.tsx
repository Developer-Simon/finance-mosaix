import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { SplitPanel } from '../../src/renderer/src/ledger/SplitPanel';
import type { Transaction } from '@mosaix/core';
import { cats, lk, mkTx } from './fixtures';

const EINRICHTUNG = cats.find((c) => c.name === 'Wohnen & Leben')!.children.find((c) => c.name === 'Einrichtung')!.id;
const DARLEHN = cats.find((c) => c.name === 'Sonstiges')!.children.find((c) => c.name === 'Darlehn')!.id;

const tx = () => mkTx({
  id: 7, date: '2026-06-10', text: 'Möbel', accountId: 2,
  lines: [{ id: 70, categoryId: EINRICHTUNG, amountCents: -89347 }],
});

type Search = (q: string) => Promise<Transaction[]>;

function setup(over: { tx?: Transaction; search?: Search } = {}) {
  const onApply = vi.fn();
  const onClose = vi.fn();
  const searchTransactions: Search = over.search ?? vi.fn((_q: string) => Promise.resolve([] as Transaction[]));
  render(
    <SplitPanel
      tx={over.tx ?? tx()}
      lookups={lk}
      searchTransactions={searchTransactions}
      onApply={onApply}
      onClose={onClose}
    />,
  );
  return { onApply, onClose, searchTransactions };
}

describe('SplitPanel', () => {
  test('is a dialog and prefills the total', () => {
    setup();
    expect(screen.getByRole('dialog', { name: 'Aufteilen' })).toBeTruthy();
    expect((screen.getByLabelText('Gesamtbetrag') as HTMLInputElement).value).toBe('-893,47');
  });

  test('live remainder and apply with the remainder as line 0', async () => {
    const user = userEvent.setup();
    const { onApply } = setup();

    await user.click(screen.getByRole('button', { name: 'Teilbetrag hinzufügen' }));
    await user.click(screen.getByRole('button', { name: 'Kategorie fehlt' }));
    await user.keyboard('Darlehn{Enter}');
    await user.type(screen.getByLabelText('Betrag'), '-850,99');

    expect(screen.getByText('Rest: -42,48')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));

    expect(onApply).toHaveBeenCalledWith({
      type: 'update',
      id: 7,
      input: expect.objectContaining({
        totalCents: -89347,
        lines: [
          expect.objectContaining({ id: 70, categoryId: EINRICHTUNG }),
          expect.objectContaining({ categoryId: DARLEHN, amountCents: -85099 }),
        ],
      }),
    });
    const [[op]] = onApply.mock.calls as [[{ input: { lines: Record<string, unknown>[] } }]];
    expect(op.input.lines[0]).not.toHaveProperty('amountCents');
  });

  test('apply is a primary button and the actions use the shared button classes', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Übernehmen' }).className).toBe('btn primary');
    expect(screen.getByRole('button', { name: 'Abbrechen' }).className).toBe('btn');
  });

  test('apply stays disabled until a partial amount exists', () => {
    setup();
    expect((screen.getByRole('button', { name: 'Übernehmen' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Mindestens ein Teilbetrag')).toBeTruthy();
  });

  test('linking a counter-booking locks the amount and sends linkedLineId', async () => {
    const user = userEvent.setup();
    const hit = mkTx({
      id: 9, date: '2026-05-03', text: 'Rückzahlung Darlehn', accountId: 1,
      lines: [{ id: 90, categoryId: null, amountCents: 85099 }],
    });
    const search = vi.fn((_q: string) => Promise.resolve([hit, tx()]));
    const { onApply } = setup({ search });

    await user.click(screen.getByRole('button', { name: 'Teilbetrag hinzufügen' }));
    await user.click(screen.getByRole('button', { name: 'verknüpfen …' }));
    await user.type(screen.getByPlaceholderText('Gegenbuchung suchen'), 'Rückz');

    await waitFor(() => expect(search).toHaveBeenCalledWith('Rückz'));
    expect(await screen.findByText('03.05.2026 · Rückzahlung Darlehn · 850,99')).toBeTruthy();
    expect(screen.queryByText('10.06.2026 · Möbel · -893,47')).toBeNull();

    await user.click(screen.getByText('03.05.2026 · Rückzahlung Darlehn · 850,99'));
    const amount = screen.getByLabelText('Betrag') as HTMLInputElement;
    expect(amount.disabled).toBe(true);
    expect(amount.value).toBe('-850,99');

    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    const [[op]] = onApply.mock.calls as [[{ input: { lines: Record<string, unknown>[] } }]];
    expect(op.input.lines[1]).toMatchObject({ linkedLineId: 90 });
    expect(op.input.lines[1]).not.toHaveProperty('amountCents');
  });

  test('dissolve turns the split into one line with the total and totalCents null', async () => {
    const user = userEvent.setup();
    const split = mkTx({
      id: 7, date: '2026-06-10', text: 'Möbel', accountId: 2, totalCents: -89347,
      lines: [
        { id: 70, categoryId: EINRICHTUNG, amountCents: -4248 },
        { id: 71, categoryId: DARLEHN, amountCents: -85099 },
      ],
    });
    const { onApply } = setup({ tx: split });
    await user.click(screen.getByRole('button', { name: 'Aufteilung aufheben' }));
    expect(onApply).toHaveBeenCalledWith({
      type: 'update',
      id: 7,
      input: expect.objectContaining({
        totalCents: null,
        lines: [expect.objectContaining({ categoryId: EINRICHTUNG, amountCents: -89347 })],
      }),
    });
  });

  test('escape closes the panel', async () => {
    const user = userEvent.setup();
    const { onClose } = setup();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test('the cancel button closes the panel', async () => {
    const user = userEvent.setup();
    const { onClose, onApply } = setup();
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onApply).not.toHaveBeenCalled();
  });
});

test('the counter-booking search hides splits and bookings that are already linked', async () => {
  const user = userEvent.setup();
  const split = mkTx({ id: 11, text: 'Split', totalCents: -100, lines: [{ id: 111, amountCents: -100 }] });
  const linked = mkTx({ id: 12, text: 'Verknüpft', lines: [{ id: 121, amountCents: 50, linkedLineId: 7 }] });
  const free = mkTx({ id: 13, text: 'Frei', lines: [{ id: 131, amountCents: 50 }] });
  setup({ search: vi.fn((_q: string) => Promise.resolve([split, linked, free])) });
  await user.click(screen.getByRole('button', { name: 'Teilbetrag hinzufügen' }));
  await user.click(screen.getByRole('button', { name: 'verknüpfen …' }));
  await user.type(screen.getByPlaceholderText('Gegenbuchung suchen'), 'x');
  expect(await screen.findByText('01.06.2026 · Frei · 0,50')).toBeTruthy();
  expect(screen.queryByText(/Split ·/)).toBeNull();
  expect(screen.queryByText(/Verknüpft ·/)).toBeNull();
});
