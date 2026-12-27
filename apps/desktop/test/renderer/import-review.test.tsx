import { formatCents } from '@mosaix/core/money';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { BalanceDiffRow, CanonRow, DepositDiffRow, DiffAction, DiffRow, SheetDiff } from '../../src/renderer/src/api/imports';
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
  deposits: [],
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

  test('review lists changed balances and counts their open conflicts', async () => {
    const user = userEvent.setup();
    const kasse = balance({
      key: 'balance:2026-06#kasse', status: 'conflict',
      excel: { cents: 100000, expression: null }, app: { cents: 90000, expression: null },
      base: { cents: 95000, expression: null }, defaultAction: null, allowed: ['take_excel', 'keep_app'],
    });
    const konto = balance({ key: 'balance:2026-06#konto', name: 'Konto', status: 'unchanged', defaultAction: 'take_excel', allowed: ['take_excel'] });
    const balanceDiff: SheetDiff = {
      ...diff,
      rows: [],
      counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 },
      balances: [kasse, konto],
    };
    const { props, rerender } = renderReview({ diffs: [balanceDiff] });

    expect(screen.getByRole('button', { name: /^Konten/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByText('Kasse').length).toBeGreaterThan(0);
    expect(screen.queryByText('Konto')).toBeNull();
    expect(screen.getByText('1 Konflikte offen – bitte für jede Zeile wählen')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Kasse: Bitte wählen' }));
    await user.click(screen.getByRole('option', { name: 'App behalten' }));
    expect(props.onDecide).toHaveBeenCalledWith('balance:2026-06#kasse', 'keep_app');

    rerender(<ReviewStep {...props} decisions={{ 'balance:2026-06#kasse': 'keep_app' }} />);
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('a correction conflict offers its own two labels', async () => {
    const user = userEvent.setup();
    const correction = row({
      key: '2026-06#7', excelNr: 7, status: 'conflict', correction: true, base: null,
      excel: canon('Lohn', 100), app: canon('Lohn alt', 100),
      defaultAction: null, allowed: ['take_excel', 'add'],
    });
    const { props } = renderReview({ diffs: [{ ...diff, rows: [correction] }] });

    expect(document.querySelector('.old')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Lohn: Bitte wählen' }));
    expect(screen.getByRole('option', { name: 'Das ist meine Korrektur' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Neue Buchung' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Excel übernehmen' })).toBeNull();

    await user.click(screen.getByRole('option', { name: 'Neue Buchung' }));
    expect(props.onDecide).toHaveBeenCalledWith('2026-06#7', 'add');
  });
});

function balance(over: Partial<BalanceDiffRow> & Pick<BalanceDiffRow, 'key' | 'status'>): BalanceDiffRow {
  return {
    name: 'Kasse', bankAccountId: 1,
    excel: { cents: 100000, expression: null }, app: null, base: null,
    defaultAction: null, allowed: [],
    ...over,
  };
}

describe('ReviewStep: Verknüpfung mit Auszug', () => {
  const CANDIDATE = { transactionId: 42, date: '2026-06-03', text: 'Miete', correction: false };
  const LINK_TEXT = 'Mit Kontoauszug verknüpfen: 2026-06-03 Miete';

  test('a unique statement match is preselected and visible', () => {
    const linked = row({
      key: '2026-06#70', excelNr: 70, status: 'new', transactionId: null,
      excel: canon('Auszug Miete', -5810), app: null, base: null,
      links: [CANDIDATE], defaultAction: 'link:42', allowed: ['add', 'skip', 'ignore'],
    });
    renderReview({ diffs: [{ ...diff, rows: [linked] }] });

    expect(screen.getByRole('button', { name: `Auszug Miete: ${LINK_TEXT}` })).toBeTruthy();
    expect(screen.getAllByText('Auszug Miete').length).toBeGreaterThan(0);
  });

  test('ambiguous matches need a choice, then Next is free', async () => {
    const user = userEvent.setup();
    const ambiguous = row({
      key: '2026-06#70', excelNr: 70, status: 'new', transactionId: null,
      excel: canon('Auszug Miete', -5810), app: null, base: null,
      links: [CANDIDATE, { ...CANDIDATE, transactionId: 43, text: 'Miete alt' }], defaultAction: null, allowed: ['add', 'skip', 'ignore'],
    });
    const { props, rerender } = renderReview({ diffs: [{ ...diff, rows: [ambiguous] }] });

    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Auszug Miete: Bitte wählen' }));
    expect(screen.getByRole('option', { name: 'Neue Buchung' })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: LINK_TEXT }));
    expect(props.onDecide).toHaveBeenCalledWith('2026-06#70', 'link:42');

    rerender(<ReviewStep {...props} decisions={{ '2026-06#70': 'link:42' }} />);
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

function deposit(over: Partial<DepositDiffRow> & Pick<DepositDiffRow, 'key' | 'status'>): DepositDiffRow {
  return {
    name: 'Festgeld A', depositId: 1,
    excel: { cents: 100000, expression: null }, app: { cents: 100000, expression: null }, base: { cents: 100000, expression: null },
    defaultAction: null, allowed: [],
    ...over,
  };
}

describe('ReviewStep: Reiter', () => {
  const mixed: SheetDiff = {
    ...diff,
    rows: [row({ key: 'b#1', status: 'new', defaultAction: 'add', allowed: ['add', 'skip'] })],
    balances: [balance({ key: 'balance:2026-06#kasse', status: 'new', defaultAction: 'take_excel', allowed: ['take_excel'] })],
    deposits: [deposit({ key: 'deposit:2026-06#a', name: 'Festgeld A', status: 'conflict', allowed: ['take_excel', 'keep_app'] })],
  };

  test('je Reiter erscheint nur ein Abschnitt, offene Konflikte sind am Reiter markiert', async () => {
    const user = userEvent.setup();
    renderReview({ diffs: [mixed] });

    expect(screen.queryByText('Festgeld A')).toBeNull();
    expect(screen.queryByText('Kasse')).toBeNull();
    expect(within(screen.getByRole('button', { name: /^Festgeld/ })).getByRole('img', { name: 'offene Entscheidung' })).toBeTruthy();
    expect(within(screen.getByRole('button', { name: /^Konten/ })).queryByRole('img')).toBeNull();

    await user.click(screen.getByRole('button', { name: /^Festgeld/ }));
    expect(screen.getAllByText('Festgeld A').length).toBeGreaterThan(0);
    expect(screen.queryByText('Miete')).toBeNull();
  });
});

describe('ReviewStep: Zins oder Ein-/Auszahlung', () => {
  test('ein geänderter Stand zeigt die Wahl mit Vorschlag', async () => {
    const user = userEvent.setup();
    const onKind = vi.fn();
    const changed = deposit({ key: 'deposit:2026-06#a', name: 'Festgeld A', status: 'excel_changed', defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'], diffCents: 1200, suggested: 'interest' });
    renderReview({ diffs: [{ ...diff, rows: [], deposits: [changed] }], onKind });
    expect(screen.getByRole('button', { name: 'Zinsen' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Ein-/Auszahlung' }));
    expect(onKind).toHaveBeenCalledWith('deposit:2026-06#a', 'flow');
  });
});

describe('ReviewStep: Festgeld', () => {
  test('der Abschnitt Festgeld zeigt nur geänderte Stände', () => {
    renderReview({
      diffs: [{
        ...diff,
        rows: [],
        counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 },
        deposits: [
          deposit({ key: 'deposit:2026-06#a', name: 'Festgeld A', status: 'excel_changed', defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'] }),
          deposit({ key: 'deposit:2026-06#b', name: 'Festgeld B', status: 'unchanged', defaultAction: null, allowed: [] }),
        ],
      }],
    });
    expect(screen.getByRole('button', { name: /^Festgeld1/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByText('Festgeld A').length).toBeGreaterThan(0);
    expect(screen.queryByText('Festgeld B')).toBeNull();
  });

  test('ein offener Konflikt im Festgeld sperrt Weiter, bis eine Wahl getroffen ist', async () => {
    const user = userEvent.setup();
    const conflict = deposit({ key: 'deposit:2026-06#a', name: 'Festgeld A', status: 'conflict', allowed: ['take_excel', 'keep_app'] });
    const { props, rerender } = renderReview({
      diffs: [{ ...diff, rows: [], counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 }, deposits: [conflict] }],
    });

    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Festgeld A: Bitte wählen' }));
    await user.click(screen.getByRole('option', { name: 'Excel übernehmen' }));
    expect(props.onDecide).toHaveBeenCalledWith('deposit:2026-06#a', 'take_excel');

    rerender(<ReviewStep {...props} diffs={[{ ...diff, rows: [], counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 }, deposits: [conflict] }]} decisions={{ 'deposit:2026-06#a': 'take_excel' }} />);
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('„Als beendet markieren“ ruft onDecide mit end auf', async () => {
    const user = userEvent.setup();
    const gone = deposit({
      key: 'deposit:2026-06#gone:festgeld a', name: 'Festgeld A', status: 'missing_in_excel',
      excel: null, defaultAction: 'keep', allowed: ['keep', 'end'],
    });
    const { props } = renderReview({
      diffs: [{ ...diff, rows: [], counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 }, deposits: [gone] }],
    });

    await user.click(screen.getByRole('button', { name: 'Festgeld A: In App behalten' }));
    await user.click(screen.getByRole('option', { name: 'Als beendet markieren' }));
    expect(props.onDecide).toHaveBeenCalledWith('deposit:2026-06#gone:festgeld a', 'end');
  });

  test('ohne alten Wert zeigt der Festgeld-Abschnitt den App-Wert als alten Wert', () => {
    renderReview({
      diffs: [{
        ...diff,
        rows: [],
        counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 },
        deposits: [deposit({
          key: 'deposit:2026-06#a', name: 'Festgeld A', status: 'excel_changed', excel: { cents: 150100, expression: null },
          app: { cents: 150000, expression: null }, base: null, defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'],
        })],
      }],
    });

    expect(document.querySelector('.review-amount .old')?.textContent).toBe(formatCents(150000));
  });

  test('outside zeigt den Hinweis und den Excel-Wert, wie der Core es liefert', () => {
    const outside = deposit({
      key: 'deposit:2026-06#a', name: 'Festgeld A', status: 'app_changed', excel: { cents: 150100, expression: null },
      app: { cents: 150000, expression: null }, base: null, defaultAction: 'keep_app', allowed: ['keep_app'], outside: true,
    });
    renderReview({
      diffs: [{ ...diff, rows: [], counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 }, deposits: [outside] }],
    });

    expect(screen.getByText(/Das Festgeld ist in diesem Monat beendet oder hat noch nicht begonnen/)).toBeTruthy();
    expect(screen.getByText(`Excel: ${formatCents(150100)}`)).toBeTruthy();
  });
});

describe('ReviewStep: Festgeld-Summen', () => {
  const sum = deposit({
    key: 'deposit:2026-06#summe', name: 'Summe', status: 'excel_changed', depositId: null,
    excel: { cents: 300100, expression: null }, app: { cents: 300000, expression: null }, base: { cents: 300000, expression: null },
    diffCents: 100, defaultAction: null, allowed: ['take_excel', 'keep_app'], assign: null,
    parts: [
      { depositId: 4, name: 'Festgeld Nord', cents: 100000, eligible: true },
      { depositId: 5, name: 'Festgeld Süd', cents: 200000, eligible: false },
      { depositId: 6, name: 'Festgeld West', cents: 0, eligible: true },
    ],
  });
  const sumDiff: SheetDiff = {
    ...diff,
    rows: [],
    counts: { ...diff.counts, new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0 },
    deposits: [sum],
  };
  const sumProps = (over: Partial<Parameters<typeof ReviewStep>[0]> = {}) => ({
    diffs: [sumDiff], decisions: {}, assignments: {}, onAssign: vi.fn(), ...over,
  });

  test('Summenzeile mit Excel übernehmen zeigt nur die geeigneten Teile; ohne Wahl bleibt Weiter gesperrt', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderReview(sumProps());
    await user.click(screen.getByRole('button', { name: /^Festgeld/ }));
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: /^Summe/ }));
    await user.click(screen.getByRole('option', { name: 'Differenz zuordnen' }));
    expect(props.onDecide).toHaveBeenCalledWith('deposit:2026-06#summe', 'take_excel');

    rerender(<ReviewStep {...props} decisions={{ 'deposit:2026-06#summe': 'take_excel' }} />);
    await user.click(screen.getByRole('button', { name: /^Differenz gehört zu/ }));
    expect(screen.queryByRole('option', { name: 'Festgeld Süd' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'Festgeld West' }));
    expect(props.onAssign).toHaveBeenCalledWith('deposit:2026-06#summe', 6);
  });

  test('eine gewählte Zuordnung gibt Weiter frei', () => {
    renderReview(sumProps({ decisions: { 'deposit:2026-06#summe': 'take_excel' }, assignments: { 'deposit:2026-06#summe': 4 } }));
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('eine Summe mit Vorschlag der Sitzung braucht keine weitere Wahl', () => {
    const suggested = { ...sum, defaultAction: 'take_excel' as const, assign: 4 };
    renderReview(sumProps({ diffs: [{ ...sumDiff, deposits: [suggested] }] }));
    expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
