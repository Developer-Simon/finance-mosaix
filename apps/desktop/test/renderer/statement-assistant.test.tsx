import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { CategoryNode } from '@mosaix/core';
import type { StatementPlan, StatementRow } from '@mosaix/core/statements';
import { AssistantContext, type AssistantLink } from '../../src/renderer/src/assistant/AssistantContext';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { StatementsApi } from '../../src/renderer/src/api/statements';
import { StatementImport } from '../../src/renderer/src/statements/StatementImport';
import { t } from '../../src/renderer/src/i18n';

const categories = [{ id: 5, parentId: null, name: 'Lebensmittel', kind: 'expense', sortOrder: 1, children: [] }] as unknown as CategoryNode[];

const ROW: StatementRow = {
  key: 'a', bookingDate: '2026-03-02', valueDate: '2026-03-02', cents: -1250, counterparty: 'Bäckerei',
  counterpartyIban: null, operation: 'Lastschrift', purpose: 'Brot', rawText: 'Brot', previous: null,
  sourceId: null, text: 'Bäckerei', party: 'BAECKEREI', suggestionsOff: false,
  suggestion: { text: 'Bäckerei', textSource: null, categoryId: null, categorySource: null },
  ownTransfer: false, candidates: [], containedIn: null, partners: [], booking: 'new', partner: null, open: [],
};

const PLAN: StatementPlan = {
  omitted: [],
  transferCategoryId: null,
  statements: [{
    iban: 'DE00', name: 'Girokonto', fileName: 'a.pdf', from: '2026-03-01', to: '2026-03-31',
    account: 3, rows: [ROW], duplicates: 0, gaps: [], stands: [],
  }],
};

function setup(withContext = true, plan: StatementPlan = PLAN) {
  const api = {
    start: vi.fn(async () => ({ importId: 'imp-1' })),
    addFile: vi.fn(async () => ({ fileName: 'a.pdf', accepted: true, accounts: [], rejection: null, draft: null })),
    accounts: vi.fn(async () => []),
    preview: vi.fn(async () => plan),
    commit: vi.fn(async () => ({
      created: 1, linked: 0, skipped: 0, pairs: 0, balances: 0, conflicts: 0,
      needsSplit: false, month: '2026-03', backupFile: 'backup.db', canUndo: true, canRedo: false,
    })),
  };
  const ledger = { categories: vi.fn(async () => categories), accounts: vi.fn(async () => []) } as unknown as LedgerApi;
  const setReview = vi.fn();
  const ask = vi.fn();
  const tree = (suggestions: ReadonlyMap<string, number>) => {
    const link: AssistantLink = { suggestions, setReview, ask };
    return (
      <AssistantContext.Provider value={withContext ? link : null}>
        <StatementImport api={api as unknown as StatementsApi} ledger={ledger} onNavigate={vi.fn()} />
      </AssistantContext.Provider>
    );
  };
  const view = render(tree(new Map()));
  const suggest = (map: ReadonlyMap<string, number>) => act(() => view.rerender(tree(map)));
  return { api, setReview, ask, suggest, view };
}

async function toReview(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(screen.getByLabelText(t('statements.choose')), [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })]);
  await user.click(screen.getByRole('button', { name: t('import.next') }));
  await screen.findByLabelText(t('statements.row.text'));
}

const askButton = () => screen.queryByRole('button', { name: t('assistant.askOne', { n: 1 }) });
const next = () => screen.getByRole('button', { name: t('import.next') });

describe('StatementImport und Assistent', () => {
  test('reports the review target only on the review step', async () => {
    const user = userEvent.setup();
    const { setReview, ask, view } = setup();
    expect(setReview).toHaveBeenLastCalledWith(null);

    await toReview(user);
    expect(setReview).toHaveBeenLastCalledWith({
      attachment: { importId: 'imp-1', accounts: {}, keys: ['a'] },
      withoutCategory: 1,
    });
    await user.click(askButton()!);
    expect(ask).toHaveBeenCalledWith(1, false);

    await user.click(next());
    expect(setReview).toHaveBeenLastCalledWith(null);
    await user.click(screen.getByRole('button', { name: t('import.back') }));
    setReview.mockClear();
    view.unmount();
    expect(setReview).toHaveBeenLastCalledWith(null);
  });

  test('attaches nothing when no row matches', async () => {
    const user = userEvent.setup();
    const learned = { ...ROW.suggestion, categoryId: 5, categorySource: { kind: 'learned' as const, count: 2 } };
    const { setReview } = setup(true, {
      ...PLAN,
      statements: [{ ...PLAN.statements[0]!, rows: [{ ...ROW, suggestion: learned }] }],
    });
    await toReview(user);
    expect(setReview).toHaveBeenLastCalledWith(null);
  });

  test('without a context there is no button', async () => {
    const user = userEvent.setup();
    setup(false);
    await toReview(user);
    expect(askButton()).toBeNull();
  });

  test('a suggestion arriving on the commit step is not booked', async () => {
    const user = userEvent.setup();
    const { api, suggest } = setup();
    await toReview(user);
    await user.click(next());

    await suggest(new Map([['a', 5]]));
    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));
    expect(api.commit).toHaveBeenCalledWith('imp-1', {
      accounts: {},
      decisions: { a: { text: 'Bäckerei', categoryId: null } },
    });
  });

  test('going back from the commit step shows the suggestion, which is then booked', async () => {
    const user = userEvent.setup();
    const { api, suggest } = setup();
    await toReview(user);
    await user.click(next());
    await suggest(new Map([['a', 5]]));

    await user.click(screen.getByRole('button', { name: t('import.back') }));
    expect(screen.getByText(t('statements.source.assistant')).className).toBe('statement-source assistant');
    await user.click(next());
    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));
    expect(api.commit).toHaveBeenCalledWith('imp-1', {
      accounts: {},
      decisions: { a: { text: 'Bäckerei', categoryId: 5 } },
    });
  });
});
