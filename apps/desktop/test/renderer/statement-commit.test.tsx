import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { ConfirmationDecisions, StatementCommitResult, StatementPlan, StatementRow } from '@mosaix/core/statements';
import type { StatementsApi } from '../../src/renderer/src/api/statements';
import { StatementCommit } from '../../src/renderer/src/statements/StatementCommit';
import type { Decisions } from '../../src/renderer/src/statements/rowsModel';
import type { DraftGroup } from '../../src/renderer/src/statements/groupsModel';
import { t } from '../../src/renderer/src/i18n';
import { currentMonth } from '../../src/renderer/src/ledger/shortcuts';

const ROW: StatementRow = {
  key: 'a',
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
};

const PLAN: StatementPlan = {
  omitted: [],
  transferCategoryId: null,
  statements: [{
    iban: 'DE00', name: 'Girokonto', fileName: 'a.pdf', from: '2026-03-01', to: '2026-03-31',
    account: 3, rows: [ROW], duplicates: 0, gaps: [], stands: [],
  }],
};

const SECOND: StatementRow = {
  ...ROW,
  key: 'b',
  cents: -750,
  text: 'Kiosk',
  suggestion: { text: 'Kiosk', textSource: null, categoryId: null, categorySource: null },
};

const PAIR: StatementPlan = {
  ...PLAN,
  statements: [{ ...PLAN.statements[0]!, rows: [ROW, SECOND] }],
};

const GROUP: DraftGroup = { id: 'a\nb', keys: ['a', 'b'], text: 'Bäckerei', booking: 'new', candidates: [] };

const RESULT: StatementCommitResult = {
  created: 0, linked: 0, skipped: 1, pairs: 0, balances: 0, conflicts: 0, deposits: 0,
  needsSplit: false, month: '2026-03', backupFile: 'backup.db', canUndo: true, canRedo: false,
};

const NO_STATEMENTS: StatementPlan = { omitted: [], transferCategoryId: null, statements: [] };

const CONFIRMATIONS: ConfirmationDecisions = {
  k1: { as: 'new', name: 'Raisin 2031', mode: 'end' },
  k2: { as: 'skip' },
};

function rendered(
  commit: StatementsApi['commit'],
  decisions: Decisions,
  onNavigate = vi.fn(),
  groups: DraftGroup[] = [],
  plan: StatementPlan = PLAN,
  confirmations?: ConfirmationDecisions,
) {
  const api = { commit } as unknown as StatementsApi;
  render(
    <StatementCommit
      api={api}
      importId="imp-1"
      plan={plan}
      decisions={decisions}
      groups={groups}
      accounts={{}}
      confirmations={confirmations}
      onBack={vi.fn()}
      onNavigate={onNavigate}
    />,
  );
  return onNavigate;
}

describe('statement commit', () => {
  test('sends only changed decisions and shows the summary', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => RESULT);
    const decisions: Decisions = { a: { booking: 'skip' } };
    rendered(commit, decisions);

    expect(screen.getByText(t('statements.commit.skipped')).previousElementSibling?.textContent).toBe('1');
    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));

    expect(commit).toHaveBeenCalledWith('imp-1', { accounts: {}, decisions: { a: { booking: 'skip' } } });
    expect(await screen.findByText(t('statements.commit.done'))).toBeTruthy();
  });

  test('the commit counts a group once and sends it', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => RESULT);
    rendered(commit, {}, vi.fn(), [GROUP], PAIR);

    // Zwei Zeilen, eine Buchung.
    expect(screen.getByText(t('statements.commit.new')).previousElementSibling?.textContent).toBe('1');
    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));

    expect(commit).toHaveBeenCalledWith('imp-1', {
      accounts: {},
      decisions: { a: { text: 'Bäckerei', categoryId: null }, b: { text: 'Kiosk', categoryId: null } },
      groups: [{ keys: ['a', 'b'], text: 'Bäckerei', booking: 'new' }],
    });
  });

  test('commits the shown text and category', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => RESULT);
    rendered(commit, {});

    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));

    expect(commit).toHaveBeenCalledWith('imp-1', { accounts: {}, decisions: { a: { text: 'Bäckerei', categoryId: null } } });
  });

  test('an error keeps the decisions', async () => {
    const user = userEvent.setup();
    const commit = vi.fn()
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValueOnce(RESULT);
    const decisions: Decisions = { a: { booking: 'skip' } };
    rendered(commit, decisions);

    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));
    expect(await screen.findByRole('alert')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenNthCalledWith(2, 'imp-1', { accounts: {}, decisions: { a: { booking: 'skip' } } });
  });

  test('conflicts and a needed split lead to the balances screen', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => ({ ...RESULT, conflicts: 2, needsSplit: true }));
    const onNavigate = rendered(commit, {});

    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));
    expect(await screen.findByText(t('statements.commit.needsSplit'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('statements.commit.toBalances') }));

    expect(onNavigate).toHaveBeenCalledWith('balances', '2026-03');
  });

  test('without confirmations the body has no confirmations field and no deposit tile', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async (_importId: string, _body: Record<string, unknown>) => RESULT);
    rendered(commit, {});

    expect(screen.queryByText(t('statements.commit.deposits'))).toBeNull();
    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));

    expect(commit.mock.calls[0]?.[1]).not.toHaveProperty('confirmations');
  });

  test('confirmation-only commit shows one deposit tile, sends the decisions and opens the deposits', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => ({ ...RESULT, deposits: 1 }));
    const onNavigate = vi.fn();
    rendered(commit, {}, onNavigate, [], NO_STATEMENTS, CONFIRMATIONS);

    // Nur die Kachel „Festgelder“: ohne Auszüge keine Umsatz-Kacheln.
    expect(screen.getByText(t('statements.commit.deposits')).previousElementSibling?.textContent).toBe('1');
    expect(screen.queryByText(t('statements.commit.linked'))).toBeNull();
    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));

    expect(commit).toHaveBeenCalledWith('imp-1', expect.objectContaining({ confirmations: CONFIRMATIONS }));
    await user.click(await screen.findByRole('button', { name: t('statements.commit.toDeposits') }));
    expect(onNavigate).toHaveBeenCalledWith('deposits', currentMonth());
  });
});
