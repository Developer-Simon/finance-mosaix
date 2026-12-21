import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { CanonRow, DiffAction, DiffRow, SheetDiff } from '../../src/renderer/src/api/imports';
import { ReviewStep } from '../../src/renderer/src/import/ReviewStep';
import { accounts, cats } from './fixtures';

const DARLEHN = cats[6]!.children[1]!.id;
const KONTO = accounts[0]!.id;

function canon(text: string, cents: number): CanonRow {
  return {
    text,
    account: KONTO,
    totalCents: null,
    lines: [{ category: DARLEHN, cents, expression: null, link: null }],
  };
}

function row(over: Partial<DiffRow> & Pick<DiffRow, 'key' | 'status'>): DiffRow {
  return {
    sheet: 'Juni 2026',
    month: '2026-06',
    excelNr: 1,
    transactionId: 1,
    renumbered: false,
    previouslyDeleted: false,
    adopted: false,
    excel: canon('Miete', -5810),
    app: canon('Miete', -5810),
    base: canon('Miete', -5810),
    defaultAction: null,
    allowed: [],
    ...over,
  };
}

const diff: SheetDiff = {
  sheet: 'Juni 2026',
  month: '2026-06',
  balances: [],
  counts: { new: 1, unchanged: 60, excel_changed: 1, app_changed: 1, conflict: 1, missing_in_excel: 0, ignored: 0 },
  rows: [
    row({
      key: '2026-06#62', excelNr: 62, status: 'new', transactionId: null,
      excel: canon('Gehalt Juni', 250000), app: null, base: null,
      defaultAction: 'add', allowed: ['add', 'skip', 'ignore'],
    }),
    row({
      key: '2026-06#3', excelNr: 3, status: 'excel_changed',
      excel: canon('Darlehen', -6810), app: canon('Darlehen', -5810), base: canon('Darlehen', -5810),
      defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'],
    }),
    row({
      key: '2026-06#4', excelNr: 4, status: 'conflict',
      excel: canon('Strom', -6810), app: canon('Strom', -5900), base: canon('Strom', -5810),
      defaultAction: null, allowed: ['take_excel', 'keep_app'],
    }),
    row({
      key: '2026-06#1', excelNr: 1, status: 'app_changed',
      excel: canon('Nur App Text', -100), app: canon('Nur App Text', -100), base: canon('Nur App Text', -100),
      defaultAction: 'keep_app', allowed: ['keep_app', 'take_excel'],
    }),
  ],
};

function renderReview(over: Partial<Parameters<typeof ReviewStep>[0]> = {}) {
  const props = {
    diffs: [diff],
    lookups: { categories: cats, accounts },
    decisions: {} as Record<string, DiffAction>,
    onDecide: vi.fn(),
    onDecideMany: vi.fn(),
    onNext: vi.fn(),
    ...over,
  };
  const view = render(<ReviewStep {...props} />);
  return { ...view, props };
}

describe('ReviewStep: Abgleich', () => {
  test('ein Konflikt zeigt „Bitte wählen“, Weiter bleibt gesperrt bis zur Wahl', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderReview();

    expect(screen.getByText('Bitte wählen')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Strom: Bitte wählen' }));
    await user.click(screen.getByRole('option', { name: 'Excel übernehmen' }));
    expect(props.onDecide).toHaveBeenCalledWith('2026-06#4', 'take_excel');

    rerender(<ReviewStep {...props} decisions={{ '2026-06#4': 'take_excel' }} />);
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('der alte Betrag ist durchgestrichen (.old) vor dem neuen', () => {
    renderReview();

    const old = document.querySelector('.old');
    expect(old?.textContent).toContain('-58,10');
    expect(screen.getAllByText('-68,10').length).toBeGreaterThan(0);
  });

  test('app_changed ist eingeklappt und wird per Klick geöffnet', async () => {
    const user = userEvent.setup();
    renderReview();

    expect(screen.getByText('1 nur in der App geändert – App bleibt')).toBeTruthy();
    expect(screen.queryByText('Nur App Text')).toBeNull();

    await user.click(screen.getByText('1 nur in der App geändert – App bleibt'));
    expect(screen.getAllByText('Nur App Text').length).toBeGreaterThan(0);
  });

  test('die Wahl „Hinzufügen“ im Kopf-Menü setzt alle erlaubten Zeilen und nennt die übrigen', async () => {
    const user = userEvent.setup();
    const bulkDiff: SheetDiff = {
      ...diff,
      rows: [
        row({ key: 'b#1', excelNr: 1, status: 'new', transactionId: null, excel: canon('A', -100), app: null, base: null, allowed: ['add', 'skip'] }),
        row({ key: 'b#2', excelNr: 2, status: 'new', transactionId: null, excel: canon('B', -200), app: null, base: null, allowed: ['add', 'skip'] }),
        row({ key: 'b#3', excelNr: 3, status: 'excel_changed', allowed: ['take_excel', 'keep_app'] }),
      ],
    };
    const { props } = renderReview({ diffs: [bulkDiff] });

    await user.click(screen.getByRole('button', { name: /Für alle/ }));
    await user.click(screen.getByRole('option', { name: 'Hinzufügen' }));

    expect(props.onDecideMany).toHaveBeenCalledWith({ 'b#1': 'add', 'b#2': 'add' });
    expect(screen.getByText('1 Zeilen erlauben diese Aktion nicht.')).toBeTruthy();
  });
});
