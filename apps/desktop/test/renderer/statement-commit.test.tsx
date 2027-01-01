import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { ConfirmationDecisions, StatementCommitResult, StatementPlan, StatementRow } from '@mosaix/core/statements';
import type { StatementsApi } from '../../src/renderer/src/api/statements';
import { StatementCommit, type DocumentCommit } from '../../src/renderer/src/statements/StatementCommit';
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
  created: 0, linked: 0, skipped: 1, pairs: 0, balances: 0, conflicts: 0, deposits: 0, trades: 0, prices: 0, rates: 0,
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
  documents?: DocumentCommit,
) {
  const api = { commit } as unknown as StatementsApi;
  render(
    <StatementCommit
      api={api}
      importId="imp-1"
      fileNames={['auszug.pdf', 'depot.pdf']}
      plan={plan}
      decisions={decisions}
      groups={groups}
      accounts={{}}
      confirmations={confirmations}
      documents={documents}
      onBack={vi.fn()}
      onNavigate={onNavigate}
    />,
  );
  return onNavigate;
}

describe('statement commit', () => {
  test('looks like the Excel step: file names, counted button, backup note, no empty extra tiles', () => {
    rendered(vi.fn(async () => RESULT), {});

    expect(screen.getByRole('heading', { name: t('import.readyTitle') })).toBeTruthy();
    expect(screen.getByText(t('statements.commit.files', { name: 'auszug.pdf', n: 1 }))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('import.commit', { n: 1 }) })).toBeTruthy();
    expect(screen.getByText(t('import.commitNote'))).toBeTruthy();
    expect(screen.queryByText(t('statements.commit.transfers'))).toBeNull();
  });

  test('sends only changed decisions and shows the summary', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => RESULT);
    const decisions: Decisions = { a: { booking: 'skip' } };
    rendered(commit, decisions);

    expect(screen.getByText(t('statements.commit.skipped')).previousElementSibling?.textContent).toBe('1');
    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

    expect(commit).toHaveBeenCalledWith('imp-1', { accounts: {}, decisions: { a: { booking: 'skip' } } });
    expect(await screen.findByText(t('import.done'))).toBeTruthy();
  });

  test('the commit counts a group once and sends it', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => RESULT);
    rendered(commit, {}, vi.fn(), [GROUP], PAIR);

    // Zwei Zeilen, eine Buchung.
    expect(screen.getByText(t('statements.commit.new')).previousElementSibling?.textContent).toBe('1');
    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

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

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

    expect(commit).toHaveBeenCalledWith('imp-1', { accounts: {}, decisions: { a: { text: 'Bäckerei', categoryId: null } } });
  });

  test('an error keeps the decisions', async () => {
    const user = userEvent.setup();
    const commit = vi.fn()
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValueOnce(RESULT);
    const decisions: Decisions = { a: { booking: 'skip' } };
    rendered(commit, decisions);

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenNthCalledWith(2, 'imp-1', { accounts: {}, decisions: { a: { booking: 'skip' } } });
  });

  test('conflicts and a needed split lead to the balances screen', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => ({ ...RESULT, conflicts: 2, needsSplit: true }));
    const onNavigate = rendered(commit, {});

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));
    expect(await screen.findByText(t('statements.commit.needsSplit'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('statements.commit.toBalances') }));

    expect(onNavigate).toHaveBeenCalledWith('balances', '2026-03');
  });

  test('without confirmations the body has no confirmations field and no deposit tile', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async (_importId: string, _body: Record<string, unknown>) => RESULT);
    rendered(commit, {});

    expect(screen.queryByText(t('statements.commit.deposits'))).toBeNull();
    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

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
    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

    expect(commit).toHaveBeenCalledWith('imp-1', expect.objectContaining({ confirmations: CONFIRMATIONS }));
    await user.click(await screen.findByRole('button', { name: t('statements.commit.toDeposits') }));
    expect(onNavigate).toHaveBeenCalledWith('deposits', currentMonth());
  });

  test('without documents in the import the body has no documents field', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async (_importId: string, _body: Record<string, unknown>) => RESULT);
    rendered(commit, {});

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

    expect(commit.mock.calls[0]?.[1]).not.toHaveProperty('documents');
    expect(screen.queryByText(t('statements.commit.trades'))).toBeNull();
  });
});

const DOCUMENT_BODY = {
  depots: { 'scalable|2345678901': { id: 5 } },
  interestAccounts: { DE99: 9 },
  decisions: { entries: { k: { choice: { as: 'new' as const } } } },
  rows: ['a'],
};

describe('statement commit: Broker-Belege', () => {
  test('with documents the summary counts trades, prices and rates', () => {
    rendered(vi.fn(async () => RESULT), {}, vi.fn(), [], NO_STATEMENTS, undefined, {
      body: DOCUMENT_BODY, counts: { trades: 2, prices: 1, rates: 3 },
    });

    expect(screen.getByText(t('statements.commit.trades')).previousElementSibling?.textContent).toBe('2');
    expect(screen.getByText(t('statements.commit.prices')).previousElementSibling?.textContent).toBe('1');
    expect(screen.getByText(t('statements.commit.rates')).previousElementSibling?.textContent).toBe('3');
  });

  test('the document choices reach the commit unchanged', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async (_importId: string, _body: Record<string, unknown>) => RESULT);
    rendered(commit, {}, vi.fn(), [], NO_STATEMENTS, undefined, { body: DOCUMENT_BODY, counts: { trades: 1, prices: 0, rates: 0 } });

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

    expect(commit).toHaveBeenCalledWith('imp-1', expect.objectContaining({ documents: DOCUMENT_BODY }));
  });

  test('links without documents in the import send the body but show no document tiles', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async (_importId: string, _body: Record<string, unknown>) => RESULT);
    rendered(commit, {}, vi.fn(), [], PLAN, undefined, { body: { ...DOCUMENT_BODY, decisions: { rowLinks: { a: false } } }, counts: null });

    expect(screen.queryByText(t('statements.commit.trades'))).toBeNull();
    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));

    expect(commit).toHaveBeenCalledWith('imp-1', expect.objectContaining({ documents: expect.objectContaining({ decisions: { rowLinks: { a: false } } }) }));
  });

  test('after the commit „Zum Depot“ leads to the portfolio', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => ({ ...RESULT, trades: 2, prices: 0, rates: 0 }));
    const onNavigate = rendered(commit, {}, vi.fn(), [], NO_STATEMENTS, undefined, { body: DOCUMENT_BODY, counts: { trades: 2, prices: 0, rates: 0 } });

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));
    await user.click(await screen.findByRole('button', { name: t('statements.commit.toPortfolio') }));

    expect(onNavigate).toHaveBeenCalledWith('portfolio', currentMonth());
    expect(screen.queryByRole('button', { name: t('statements.commit.toDeposits') })).toBeNull();
  });

  test('rates after the commit also lead to the deposits', async () => {
    const user = userEvent.setup();
    const commit = vi.fn(async () => ({ ...RESULT, trades: 0, rates: 2 }));
    const onNavigate = rendered(commit, {}, vi.fn(), [], NO_STATEMENTS, undefined, { body: DOCUMENT_BODY, counts: { trades: 0, prices: 0, rates: 2 } });

    await user.click(screen.getByRole('button', { name: / übernehmen$/ }));
    await user.click(await screen.findByRole('button', { name: t('statements.commit.toDeposits') }));

    expect(onNavigate).toHaveBeenCalledWith('deposits', currentMonth());
  });
});
