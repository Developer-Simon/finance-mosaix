import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { BalanceDiffRow, CanonRow, CommitBody, CommitResult, DepositDiffRow, DiffAction, DiffRow, ImportSession, ImportsApi, SheetDiff } from '../../src/renderer/src/api/imports';
import { CommitStep } from '../../src/renderer/src/import/CommitStep';
import { accounts, cats } from './fixtures';

/** Kacheln der Zusammenfassung als „ZahlBezeichnung“. */
const tiles = () =>
  within(screen.getByRole('list', { name: 'Zusammenfassung' })).getAllByRole('listitem').map((li) => li.textContent);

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

const diffs: SheetDiff[] = [
  {
    sheet: 'Juni 2026',
    month: '2026-06',
    balances: [],
    deposits: [],
    counts: { new: 1, unchanged: 1, excel_changed: 1, app_changed: 0, conflict: 0, missing_in_excel: 0, ignored: 1 },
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
        key: '2026-06#5', excelNr: 5, status: 'new', transactionId: null,
        excel: canon('Kino', -1200), app: null, base: null,
        defaultAction: null, allowed: ['add', 'skip', 'ignore'],
      }),
    ],
  },
];

const decisions: Record<string, DiffAction> = { '2026-06#5': 'ignore' };

const session = {
  importId: 'imp-1',
  fileName: 'Haushalt.xlsx',
  sheets: [],
  skipped: [],
  columns: [],
  accounts: [],
} as unknown as ImportSession;

const body: CommitBody = { sheets: [], columns: {}, accounts: {}, bankAccounts: {}, deposits: {}, decisions };

const result: CommitResult = {
  created: 1, updated: 1, deleted: 0, ignored: 1, skipped: 0, balances: 0, deposits: 0, trades: 0, prices: 0,
  backupFile: 'backup.db', canUndo: true, canRedo: false,
};

function renderCommit(commit = vi.fn().mockResolvedValue(result)) {
  const api = { commit } as unknown as ImportsApi;
  const onNavigate = vi.fn();
  const onAnother = vi.fn();
  render(
    <CommitStep
      api={api}
      session={session}
      body={body}
      diffs={diffs}
      decisions={decisions}
      bookId="book-1"
      onNavigate={onNavigate}
      onAnother={onAnother}
    />,
  );
  return { commit, onNavigate, onAnother };
}

function balance(key: string, status: BalanceDiffRow['status'], defaultAction: DiffAction | null): BalanceDiffRow {
  return {
    key, name: 'Kasse', bankAccountId: 1, status,
    excel: { cents: 100, expression: null }, app: null, base: null,
    defaultAction, allowed: defaultAction === null ? ['take_excel', 'keep_app'] : [defaultAction],
  };
}

describe('CommitStep', () => {
  beforeEach(() => {
    globalThis.localStorage?.clear();
  });

  test('zeigt die Zusammenfassung aus Entscheidungen und Standardaktionen', () => {
    renderCommit();
    expect(tiles()).toEqual(['1Neu', '1Aktualisiert', '0Gelöscht', '1Ignoriert']);
    expect(screen.getByRole('button', { name: '2 Änderungen übernehmen' })).toBeTruthy();
    expect(screen.getByText(/Vor der Übernahme wird eine Sicherung angelegt/)).toBeTruthy();
  });

  test('the summary counts balances', () => {
    const withBalances: SheetDiff[] = [
      { ...diffs[0]!, balances: [
        balance('balance:2026-06#kasse', 'new', 'add'),
        balance('balance:2026-06#konto', 'excel_changed', 'take_excel'),
        balance('balance:2026-06#spar', 'conflict', null),
      ] },
    ];
    const api = { commit: vi.fn() } as unknown as ImportsApi;
    render(
      <CommitStep
        api={api}
        session={session}
        body={body}
        diffs={withBalances}
        decisions={{ ...decisions, 'balance:2026-06#spar': 'keep_app' }}
        bookId="book-1"
        onNavigate={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    expect(tiles()).toEqual(['1Neu', '1Aktualisiert', '0Gelöscht', '1Ignoriert', '2Kontostände']);
    expect(screen.getByRole('button', { name: '4 Änderungen übernehmen' })).toBeTruthy();
  });

  test('nach dem Commit erscheinen Erfolgsmeldung, Merker und Navigation zu den Buchungen', async () => {
    const { commit, onNavigate, onAnother } = renderCommit();
    await userEvent.click(screen.getByRole('button', { name: '2 Änderungen übernehmen' }));

    expect(commit).toHaveBeenCalledWith('imp-1', body);
    expect(await screen.findByText('Import abgeschlossen')).toBeTruthy();
    expect(globalThis.localStorage?.getItem('mosaix.lastImport.book-1')).toBe('Haushalt.xlsx');

    await userEvent.click(screen.getByRole('button', { name: 'Zu den Buchungen' }));
    expect(onNavigate).toHaveBeenCalledWith('ledger', '2026-06');

    await userEvent.click(screen.getByRole('button', { name: 'Weitere Datei importieren' }));
    expect(onAnother).toHaveBeenCalledTimes(1);
  });

  test('Festgeld-Änderungen allein ergeben eine Übernahme und eine eigene Kachel', () => {
    const deposits: DepositDiffRow[] = [
      { key: 'deposit:2026-06#a', name: 'Festgeld A', depositId: null, status: 'new', excel: { cents: 100, expression: null }, app: null, base: null, defaultAction: 'add', allowed: ['add', 'skip'] },
      { key: 'deposit:2026-06#b', name: 'Festgeld B', depositId: 2, status: 'missing_in_excel', excel: null, app: { cents: 100, expression: null }, base: null, defaultAction: 'end', allowed: ['keep', 'end'] },
    ];
    const onlyDeposits: SheetDiff[] = [{ ...diffs[0]!, rows: [], counts: { ...diffs[0]!.counts, new: 0, unchanged: 0, excel_changed: 0, conflict: 0, missing_in_excel: 0, ignored: 0 }, deposits }];
    const api = { commit: vi.fn() } as unknown as ImportsApi;
    render(
      <CommitStep
        api={api}
        session={session}
        body={body}
        diffs={onlyDeposits}
        decisions={{}}
        bookId="book-1"
        onNavigate={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    expect(tiles()).toEqual(['0Neu', '0Aktualisiert', '0Gelöscht', '0Ignoriert', '2Festgeld-Stände']);
    expect(screen.getByRole('button', { name: '2 Änderungen übernehmen' })).toBeTruthy();
  });
});

describe('CommitStep: Festgeld-Summen', () => {
  test('eine zugeordnete Summenzeile zählt als ein geänderter Stand', () => {
    const sum: DepositDiffRow = {
      key: 'deposit:2026-06#summe', name: 'Summe', depositId: null, status: 'excel_changed',
      excel: { cents: 300100, expression: null }, app: { cents: 300000, expression: null }, base: { cents: 300000, expression: null },
      defaultAction: 'take_excel', allowed: ['take_excel', 'keep_app'], assign: 4,
      parts: [
        { depositId: 4, name: 'Festgeld Nord', cents: 100000, eligible: true },
        { depositId: 5, name: 'Festgeld Süd', cents: 200000, eligible: true },
      ],
    };
    const onlySum: SheetDiff[] = [{ ...diffs[0]!, rows: [], counts: { ...diffs[0]!.counts, new: 0, unchanged: 0, excel_changed: 0, conflict: 0, missing_in_excel: 0, ignored: 0 }, deposits: [sum] }];
    render(
      <CommitStep
        api={{ commit: vi.fn() } as unknown as ImportsApi}
        session={session}
        body={{ ...body, depositAssignments: { 'deposit:2026-06#summe': 4 } }}
        diffs={onlySum}
        decisions={{}}
        bookId="book-1"
        onNavigate={vi.fn()}
        onAnother={vi.fn()}
      />,
    );
    expect(tiles()).toEqual(['0Neu', '0Aktualisiert', '0Gelöscht', '0Ignoriert', '1Festgeld-Stände']);
    expect(screen.getByRole('button', { name: '1 Änderungen übernehmen' })).toBeTruthy();
  });
});
