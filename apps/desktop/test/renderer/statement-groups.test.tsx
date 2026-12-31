import { useState } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { Account, CombineBlock, CategoryNode } from '@mosaix/core';
import type { BookingCandidate, StatementAccountProposal, StatementPlan, StatementRow } from '@mosaix/core/statements';
import { formatCents } from '@mosaix/core/money';
import { StatementReview } from '../../src/renderer/src/statements/StatementReview';
import { StatementImport } from '../../src/renderer/src/statements/StatementImport';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { StatementsApi, UploadedStatement } from '../../src/renderer/src/api/statements';
import type { DraftGroup } from '../../src/renderer/src/statements/groupsModel';
import type { Decisions } from '../../src/renderer/src/statements/rowsModel';
import { t } from '../../src/renderer/src/i18n';

type Answer = { block: CombineBlock | null; candidates: BookingCandidate[] };

const CATEGORIES = [
  { id: 5, parentId: null, name: 'Lebensmittel', kind: 'expense', sortOrder: 1, children: [] },
  { id: 7, parentId: null, name: 'Freizeit', kind: 'expense', sortOrder: 2, children: [] },
] as unknown as CategoryNode[];

function row(key: string, overrides: Partial<StatementRow> = {}): StatementRow {
  return {
    key,
    bookingDate: '2026-03-02',
    valueDate: '2026-03-02',
    cents: -1250,
    counterparty: 'Bäckerei',
    counterpartyIban: null,
    operation: 'Lastschrift',
    purpose: 'Brot',
    rawText: 'Brot',
    previous: null,
    sourceId: null,
    text: 'Bäckerei',
    party: 'BAECKEREI',
    suggestionsOff: false,
    suggestion: { text: 'Bäckerei', textSource: null, categoryId: null, categorySource: null },
    ownTransfer: false,
    candidates: [],
    containedIn: null,
    partners: [],
    booking: 'new',
    partner: null,
    open: [],
    ...overrides,
  };
}

function plan(rows: StatementRow[]): StatementPlan {
  return {
    omitted: [],
    transferCategoryId: null,
    statements: [{
      iban: 'DE00',
      name: 'Girokonto',
      fileName: 'a.pdf',
      from: '2026-03-01',
      to: '2026-03-31',
      account: 3,
      rows,
      duplicates: 0,
      gaps: [],
      stands: [],
    }],
  };
}

function answer(block: CombineBlock | null = null, candidates: BookingCandidate[] = []): Promise<Answer> {
  return Promise.resolve({ block, candidates });
}

/** Hält Entscheidungen und Gruppen wie die Eltern-Komponente. */
function Harness({ value, checkGroup, onGroups }: {
  value: StatementPlan;
  checkGroup(keys: string[]): Promise<Answer>;
  onGroups?(next: DraftGroup[]): void;
}) {
  const [decisions, setDecisions] = useState<Decisions>({});
  const [groups, setGroups] = useState<DraftGroup[]>([]);
  return (
    <StatementReview
      plan={value}
      decisions={decisions}
      categories={CATEGORIES}
      groups={groups}
      onChange={setDecisions}
      onGroups={(next) => {
        onGroups?.(next);
        setGroups(next);
      }}
      checkGroup={checkGroup}
      kept={new Set()}
      onKeep={vi.fn()}
      onBack={vi.fn()}
      onNext={vi.fn()}
    />
  );
}

function rowEl(index: number): HTMLElement {
  return document.querySelectorAll<HTMLElement>('.statement-row')[index] as HTMLElement;
}

function rowCheck(text: string): HTMLInputElement {
  return screen.getByRole('checkbox', { name: t('statements.group.select', { text }) }) as HTMLInputElement;
}

function groupEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.statement-group');
}

function combineButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: t('statements.group.combine') }) as HTMLButtonElement;
}

async function combine(user: ReturnType<typeof userEvent.setup>) {
  await user.click(combineButton());
  await waitFor(() => expect(groupEl()).not.toBeNull());
}

describe('statement groups in the review', () => {
  test('two selected rows combine into one line with their sum', async () => {
    const user = userEvent.setup();
    const checkGroup = vi.fn((_keys: string[]) => answer());
    render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk', cents: -750 })])} checkGroup={checkGroup} />);

    await user.click(rowCheck('Bäckerei'));
    expect(screen.getByText(t('statements.group.selectedOne'))).toBeTruthy();
    expect(combineButton().disabled).toBe(true);

    await user.click(rowCheck('Kiosk'));
    expect(screen.getByText(t('statements.group.selected', { n: 2, amount: formatCents(-2000) }))).toBeTruthy();
    expect(combineButton().disabled).toBe(false);

    await combine(user);
    expect(checkGroup).toHaveBeenCalledWith(['a', 'b']);
    const group = groupEl()!;
    expect(group.querySelector('.statement-row-amount')!.textContent).toBe(formatCents(-2000));
    expect((screen.getByLabelText(t('statements.group.text')) as HTMLInputElement).value).toBe('Bäckerei');
    expect(group.querySelectorAll('.statement-row')).toHaveLength(2);
    expect(screen.queryByRole('checkbox', { name: t('statements.group.select', { text: 'Kiosk' }) })).toBeNull();
  });

  test('the category of each line decides the result', async () => {
    const user = userEvent.setup();
    const first = { suggestion: { text: 'Bäckerei', textSource: null, categoryId: 5, categorySource: { kind: 'excel' as const, text: 'x' } } };
    const other = (categoryId: number) => ({
      text: 'Kiosk',
      cents: -750,
      suggestion: { text: 'Kiosk', textSource: null, categoryId, categorySource: { kind: 'excel' as const, text: 'x' } },
    });

    const split = render(<Harness value={plan([row('a', first), row('b', other(7))])} checkGroup={() => answer()} />);
    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);
    expect(groupEl()!.textContent).toContain(t('statements.group.parts', { n: 2 }));
    split.unmount();

    render(<Harness value={plan([row('a', first), row('b', other(5))])} checkGroup={() => answer()} />);
    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);
    expect(groupEl()!.textContent).toContain(t('statements.group.one'));
  });

  test('a blocked group names the reason and keeps the selection', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk' })])} checkGroup={() => answer('account')} />);

    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await user.click(combineButton());

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe(t('combine.block.account'));
    expect(groupEl()).toBeNull();
    expect(rowCheck('Bäckerei').checked).toBe(true);
    expect(rowCheck('Kiosk').checked).toBe(true);
  });

  test('an existing booking with the sum is preselected', async () => {
    const user = userEvent.setup();
    const invest: BookingCandidate = { transactionId: 12, date: '2026-03-02', text: 'Invest', excelNr: 12 };
    render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk' })])} checkGroup={() => answer(null, [invest])} />);

    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);

    expect(groupEl()!.classList.contains('is-open')).toBe(false);
    expect(within(groupEl()!).getByText(t('statements.row.link', { nr: 12, text: 'Invest' }))).toBeTruthy();
    expect((screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('several candidates keep next disabled until chosen', async () => {
    const user = userEvent.setup();
    const invest: BookingCandidate = { transactionId: 12, date: '2026-03-02', text: 'Invest', excelNr: 12 };
    const miete: BookingCandidate = { transactionId: 13, date: '2026-03-03', text: 'Miete', excelNr: 13 };
    render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk' })])} checkGroup={() => answer(null, [invest, miete])} />);

    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);

    expect(groupEl()!.classList.contains('is-open')).toBe(true);
    expect((screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement).disabled).toBe(true);

    // Der erste Knopf in der Gruppenzeile ist die Buchungswahl.
    await user.click(within(groupEl()!).getAllByRole('button')[0] as HTMLElement);
    await user.click(screen.getByRole('option', { name: t('statements.row.link', { nr: 13, text: 'Miete' }) }));

    expect(groupEl()!.classList.contains('is-open')).toBe(false);
    expect((screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('separating brings the rows back with their categories', async () => {
    const user = userEvent.setup();
    const withCategory = (text: string, cents: number) => row(text, {
      text,
      cents,
      suggestion: { text, textSource: null, categoryId: 5, categorySource: { kind: 'excel', text: 'x' } },
    });
    render(<Harness value={plan([withCategory('a', -1250), withCategory('b', -750)])} checkGroup={() => answer()} />);

    await user.click(rowCheck('a'));
    await user.click(rowCheck('b'));
    await combine(user);
    await user.click(within(groupEl()!).getByRole('button', { name: t('statements.group.separate') }));

    await waitFor(() => expect(groupEl()).toBeNull());
    expect(document.querySelectorAll('.statement-row')).toHaveLength(2);
    expect(within(rowEl(0)).getByText('Lebensmittel')).toBeTruthy();
    expect(within(rowEl(1)).getByText('Lebensmittel')).toBeTruthy();
    expect(rowCheck('a').checked).toBe(false);
  });

  test('an assistant category still arrives inside a group', async () => {
    const user = userEvent.setup();
    const assisted = row('a', {
      suggestion: { text: 'Bäckerei', textSource: null, categoryId: 5, categorySource: { kind: 'assistant' } },
    });
    render(<Harness value={plan([assisted, row('b', { text: 'Kiosk' })])} checkGroup={() => answer()} />);

    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);

    const member = rowEl(0);
    expect(within(member).getByText('Lebensmittel')).toBeTruthy();
    expect(within(member).getByText(t('statements.source.assistant'))).toBeTruthy();
  });

  test('works with the keyboard alone', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk' })])} checkGroup={() => answer()} />);

    rowCheck('Bäckerei').focus();
    await user.keyboard(' ');
    rowCheck('Kiosk').focus();
    await user.keyboard(' ');
    expect(rowCheck('Kiosk').checked).toBe(true);

    combineButton().focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(groupEl()).not.toBeNull());
    expect(document.activeElement).toBe(groupEl());

    within(groupEl()!).getByRole('button', { name: t('statements.group.separate') }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(groupEl()).toBeNull());
    expect(document.activeElement).toBe(rowCheck('Bäckerei'));
  });

  test('a grouped row is no transfer partner for other rows', async () => {
    const user = userEvent.setup();
    const open = row('x', {
      text: 'Miete',
      cents: -900,
      partners: [{ key: 'g', iban: 'DE00', date: '2026-03-02', text: 'Umbuchung' }],
      open: ['partner'],
    });
    const g = row('g', { text: 'Kiosk', cents: -750, partners: [{ key: 'x', iban: 'DE00', date: '2026-03-02', text: 'Miete' }] });
    render(<Harness value={plan([open, g, row('h', { text: 'Bäckerei' })])} checkGroup={() => answer()} />);

    await user.click(rowCheck('Kiosk'));
    await user.click(rowCheck('Bäckerei'));
    await combine(user);

    // Der Übertragsmenü-Knopf ist der zweite Knopf in der Zeile von x.
    await user.click(within(rowEl(0)).getAllByRole('button')[1] as HTMLElement);
    expect(screen.queryByRole('option', { name: t('statements.row.transfer', { account: 'Girokonto', date: '2026-03-02' }) })).toBeNull();
    expect(screen.getByRole('option', { name: t('statements.row.transferOpen') })).toBeTruthy();
  });

  test('a booking linked by a group is not offered to other rows', async () => {
    const user = userEvent.setup();
    const invest: BookingCandidate = { transactionId: 12, date: '2026-03-02', text: 'Invest', excelNr: 12 };
    const first = row('a', { text: 'Miete', candidates: [invest] });
    render(<Harness value={plan([first, row('b', { text: 'Kiosk' }), row('c', { text: 'Bäckerei' })])} checkGroup={() => answer(null, [invest])} />);

    await user.click(rowCheck('Kiosk'));
    await user.click(rowCheck('Bäckerei'));
    await combine(user);
    expect(within(groupEl()!).getByText(t('statements.row.link', { nr: 12, text: 'Invest' }))).toBeTruthy();

    await user.click(within(rowEl(0)).getAllByRole('button')[0] as HTMLElement);
    expect(screen.queryByRole('option', { name: t('statements.row.link', { nr: 12, text: 'Invest' }) })).toBeNull();
  });

  test('a late answer after leaving the review changes nothing', async () => {
    const user = userEvent.setup();
    let resolve: (value: Answer) => void = () => undefined;
    const pending = new Promise<Answer>((done) => {
      resolve = done;
    });
    const checkGroup = vi.fn((_keys: string[]) => pending);
    const onGroups = vi.fn();
    const view = render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk' })])} checkGroup={checkGroup} onGroups={onGroups} />);

    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await user.click(combineButton());
    expect(checkGroup).toHaveBeenCalledTimes(1);

    view.unmount();
    await act(async () => {
      resolve({ block: null, candidates: [] });
    });
    expect(onGroups).not.toHaveBeenCalled();
  });

  test('combining moves the focus to the group, separating back to the first row', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk' })])} checkGroup={() => answer()} />);

    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);
    await waitFor(() => expect(document.activeElement).toBe(groupEl()));

    await user.click(within(groupEl()!).getByRole('button', { name: t('statements.group.separate') }));
    await waitFor(() => expect(document.activeElement).toBe(rowCheck('Bäckerei')));
  });

  test('the group text appears once, in its input', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan([row('a'), row('b', { text: 'Kiosk' })])} checkGroup={() => answer()} />);

    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);

    const input = screen.getByLabelText(t('statements.group.text')) as HTMLInputElement;
    await user.clear(input);
    await user.type(input, 'Miete März');

    expect(input.value).toBe('Miete März');
    expect(within(groupEl()!).queryByText('Miete März')).toBeNull();
    expect(groupEl()!.getAttribute('aria-label')).toBe('Miete März');
  });
});

/** Ein Konto ohne Vorauswahl, das den Konten-Schritt zeigt. */
const SAVINGS: StatementAccountProposal = {
  iban: 'DE11',
  name: 'Tagesgeld',
  institution: 'Bank',
  kind: 'savings',
  bankAccountId: null,
  bank: { create: { name: 'Bank Tagesgeld', kind: 'savings' } },
  account: 'new:Tagesgeld',
  accountByKind: { giro: 'new:Bank', savings: 'new:Tagesgeld', broker_cash: 'new:Bank' },
  withoutIban: [],
  banks: [],
  settled: false,
};

const LEDGER: Account[] = [{ id: 3, name: 'Giro', archived: false }];

describe('statement groups and the account step', () => {
  test('going back to the accounts drops the groups', async () => {
    const user = userEvent.setup();
    const accepted: UploadedStatement = {
      fileName: 'a.pdf',
      accepted: true,
      accounts: [{ iban: 'DE11', name: 'Tagesgeld', from: '2026-03-01', to: '2026-03-31', lines: 2 }],
      rejection: null,
      draft: null,
      confirmation: null, document: null,
    };
    const rows = plan([row('a'), row('b', { text: 'Kiosk', cents: -750 })]);
    const api = {
      start: vi.fn(async () => ({ importId: 'imp-1' })),
      addFile: vi.fn(async () => accepted),
      removeFile: vi.fn(async () => {}),
      accounts: vi.fn(async () => [SAVINGS]),
      preview: vi.fn(async () => rows),
      documentPlan: vi.fn(async () => ({ securities: [], depots: [], entries: [], known: 0, holdings: [], interest: [], rowLinks: [], open: [], counts: { trades: 0, prices: 0, rates: 0 } })),
      group: vi.fn(async () => ({ block: null, candidates: [] })),
      commit: vi.fn(async (_id: string, _body: unknown) => ({ created: 1, linked: 0, skipped: 0, pairs: 0, balances: 0, conflicts: 0, needsSplit: false, month: '2026-03', backupFile: 'b.db', canUndo: true, canRedo: false })),
      discard: vi.fn(async () => {}),
    };
    const ledger = { categories: vi.fn(async () => CATEGORIES), accounts: vi.fn(async () => LEDGER) } as unknown as LedgerApi;
    render(<StatementImport api={api as unknown as StatementsApi} ledger={ledger} onNavigate={vi.fn()} />);

    // Datei, Konten, Vorschau.
    await user.upload(screen.getByLabelText(t('statements.choose')), new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
    await screen.findByText('a.pdf');
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: t('import.next') }));
    await screen.findByRole('checkbox', { name: t('statements.group.select', { text: 'Bäckerei' }) });

    // Zwei Zeilen zu einer Gruppe, dann zurück zu den Konten.
    await user.click(rowCheck('Bäckerei'));
    await user.click(rowCheck('Kiosk'));
    await combine(user);
    await user.click(screen.getByRole('button', { name: t('import.back') }));
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: t('import.next') }));

    // Die Vorschau beginnt ohne Gruppe.
    await screen.findByRole('checkbox', { name: t('statements.group.select', { text: 'Bäckerei' }) });
    expect(groupEl()).toBeNull();

    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: / übernehmen$/ }));
    expect(api.commit).toHaveBeenCalledTimes(1);
    expect(api.commit.mock.calls[0]![1]).not.toHaveProperty('groups');
  });
});
