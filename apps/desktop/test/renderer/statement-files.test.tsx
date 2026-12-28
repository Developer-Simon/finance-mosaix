import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { StatementsApi, UploadedStatement } from '../../src/renderer/src/api/statements';
import type { ConfirmationCheck, ConfirmationItem, StatementPlan } from '@mosaix/core/statements';
import { StatementImport } from '../../src/renderer/src/statements/StatementImport';
import { t, setLocale } from '../../src/renderer/src/i18n';
import { formatEuro } from '../../src/renderer/src/reports/format';

const ledger = {
  categories: vi.fn(async () => []),
  accounts: vi.fn(async () => []),
} as unknown as LedgerApi;

const ACCOUNTS = [{ iban: 'DE00', name: 'Girokonto', from: '2026-01-01', to: '2026-01-31', lines: 3 }];

function accepted(fileName: string): UploadedStatement {
  return { fileName, accepted: true, accounts: ACCOUNTS, rejection: null, draft: null, confirmation: null };
}

function confirmed(fileName: string, key: string): UploadedStatement {
  return {
    fileName,
    accepted: true,
    accounts: [],
    rejection: null,
    draft: null,
    confirmation: { key, bank: 'Raisin Bank', principalCents: 1000000, maturity: '2030-12-04' },
  };
}

function rendered(addFileImpl: StatementsApi['addFile']) {
  const api = {
    start: vi.fn(async () => ({ importId: 'imp-1' })),
    addFile: vi.fn(addFileImpl),
    removeFile: vi.fn(async () => {}),
    accounts: vi.fn(async () => []),
    preview: vi.fn(),
    group: vi.fn(),
    commit: vi.fn(),
    discard: vi.fn(async () => {}),
    acceptDraft: vi.fn(async () => {
      throw new Error('not called');
    }),
    confirmations: vi.fn(async () => ({ items: [], targets: [] })),
    checkConfirmations: vi.fn(async () => ({ problems: [], splits: [] })),
    removeConfirmation: vi.fn(async () => {}),
  };
  render(<StatementImport api={api} ledger={ledger} onNavigate={vi.fn()} />);
  return api;
}

function pdfInput() {
  return screen.getByLabelText(t('statements.choose'));
}

describe('StatementImport: Dateischritt', () => {
  test('several files upload one after another, a rejected one shows page and line', async () => {
    const user = userEvent.setup();
    const api = rendered(async (_id, file) => {
      if (file.name === 'b.pdf') {
        return { fileName: 'b.pdf', accepted: false, accounts: [], rejection: { reason: 'unreadable_line', page: 2, line: 5 }, draft: null, confirmation: null };
      }
      return accepted(file.name);
    });

    await user.upload(pdfInput(), [
      new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }),
      new File(['%PDF'], 'b.pdf', { type: 'application/pdf' }),
      new File(['%PDF'], 'c.pdf', { type: 'application/pdf' }),
    ]);

    expect(await screen.findByText('c.pdf')).toBeTruthy();
    const calls = api.addFile.mock.calls.map((call) => (call[1] as File).name);
    expect(calls).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    expect(api.start).toHaveBeenCalledTimes(1);

    const list = screen.getByRole('list', { name: t('statements.list') });
    const rejected = within(list).getByText('b.pdf').closest('li');
    expect(rejected?.classList.contains('rejected')).toBe(true);
    expect(within(rejected as HTMLElement).getByRole('alert').textContent).toBe('Zeile nicht lesbar (Seite 2, Zeile 5)');
    expect(within(rejected as HTMLElement).queryByRole('button', { name: t('statements.remove') })).toBeNull();
  });

  test('a removed file is gone and Next follows', async () => {
    const user = userEvent.setup();
    const api = rendered(async (_id, file) => accepted(file.name));
    const next = () => screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;

    expect(next().disabled).toBe(true);

    await user.upload(pdfInput(), [
      new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }),
      new File(['%PDF'], 'c.pdf', { type: 'application/pdf' }),
    ]);
    expect(await screen.findByText('c.pdf')).toBeTruthy();
    expect(next().disabled).toBe(false);

    const list = screen.getByRole('list', { name: t('statements.list') });
    const first = within(list).getByText('a.pdf').closest('li') as HTMLElement;
    await user.click(within(first).getByRole('button', { name: t('statements.remove') }));

    expect(api.removeFile).toHaveBeenCalledWith('imp-1', 0);
    expect(screen.queryByText('a.pdf')).toBeNull();
    expect(screen.getByText('c.pdf')).toBeTruthy();

    const second = within(list).getByText('c.pdf').closest('li') as HTMLElement;
    await user.click(within(second).getByRole('button', { name: t('statements.remove') }));

    expect(api.removeFile).toHaveBeenLastCalledWith('imp-1', 0);
    expect(screen.queryByText('c.pdf')).toBeNull();
    expect(next().disabled).toBe(true);
  });

  test('a deposit confirmation shows bank, amount and maturity, but no accounts', async () => {
    const user = userEvent.setup();
    rendered(async (_id, file) => confirmed(file.name, 'k1'));

    await user.upload(pdfInput(), [new File(['%PDF'], 'conf.pdf', { type: 'application/pdf' })]);

    const list = await screen.findByRole('list', { name: t('statements.list') });
    const item = within(list).getByText('conf.pdf').closest('li') as HTMLElement;
    expect(within(item).getByText('Raisin Bank')).toBeTruthy();
    expect(within(item).getByText(formatEuro(1000000))).toBeTruthy();
    expect(within(item).getByText('fällig 04.12.2030')).toBeTruthy();
    expect(within(item).queryByText('Girokonto')).toBeNull();
  });

  test('two confirmations with the same file name and different keys both show', async () => {
    const user = userEvent.setup();
    let uploads = 0;
    rendered(async (_id, file) => confirmed(file.name, uploads++ === 0 ? 'k1' : 'k2'));

    await user.upload(pdfInput(), [
      new File(['%PDF'], 'bestaetigung.pdf', { type: 'application/pdf' }),
      new File(['%PDF'], 'bestaetigung.pdf', { type: 'application/pdf' }),
    ]);

    expect(await screen.findAllByText('bestaetigung.pdf')).toHaveLength(2);
  });

  test('two confirmations with the same key show once', async () => {
    const user = userEvent.setup();
    rendered(async (_id, file) => confirmed(file.name, 'k1'));

    await user.upload(pdfInput(), [
      new File(['%PDF'], 'bestaetigung.pdf', { type: 'application/pdf' }),
      new File(['%PDF'], 'bestaetigung.pdf', { type: 'application/pdf' }),
    ]);

    expect(await screen.findByText('bestaetigung.pdf')).toBeTruthy();
    expect(screen.getAllByText('bestaetigung.pdf')).toHaveLength(1);
  });

  test('removing a statement counts only statements; removing a confirmation uses its key', async () => {
    const user = userEvent.setup();
    const api = rendered(async (_id, file) => (file.name === 'conf.pdf' ? confirmed('conf.pdf', 'k1') : accepted(file.name)));

    await user.upload(pdfInput(), [
      new File(['%PDF'], 'conf.pdf', { type: 'application/pdf' }),
      new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }),
      new File(['%PDF'], 'b.pdf', { type: 'application/pdf' }),
    ]);

    const list = await screen.findByRole('list', { name: t('statements.list') });
    const second = within(list).getByText('b.pdf').closest('li') as HTMLElement;
    await user.click(within(second).getByRole('button', { name: t('statements.remove') }));
    expect(api.removeFile).toHaveBeenCalledWith('imp-1', 1);

    const confirmation = within(list).getByText('conf.pdf').closest('li') as HTMLElement;
    await user.click(within(confirmation).getByRole('button', { name: t('statements.remove') }));
    expect(api.removeConfirmation).toHaveBeenCalledWith('imp-1', 'k1');
    expect(screen.queryByText('conf.pdf')).toBeNull();
  });

  test('the term_mismatch reason has a text in German and in English', async () => {
    const user = userEvent.setup();
    rendered(async (_id, file) => ({
      fileName: file.name,
      accepted: false,
      accounts: [],
      rejection: { reason: 'term_mismatch', page: null, line: null },
      draft: null,
      confirmation: null,
    }));

    await user.upload(pdfInput(), [new File(['%PDF'], 'x.pdf', { type: 'application/pdf' })]);

    expect((await screen.findByRole('alert')).textContent).toBe('Laufzeit und Fälligkeit passen nicht zusammen');
    setLocale('en');
    try {
      expect(t('statements.reject.term_mismatch')).toBe('Term and maturity date do not match');
    } finally {
      setLocale('de');
    }
  });
});

const CONFIRMATION: ConfirmationItem = {
  key: 'k1',
  bank: 'Raisin Bank',
  principalCents: 1000000,
  rateMilli: 3100,
  months: 60,
  start: '2026-12-04',
  maturity: '2031-12-04',
  printedMaturity: null,
  known: null,
  name: 'Raisin 2031',
  mode: 'end',
  preset: { as: 'new' },
};

const STATEMENT_PLAN: StatementPlan = {
  omitted: [],
  transferCategoryId: null,
  statements: [{
    iban: 'DE00', name: 'Girokonto', fileName: 'a.pdf', from: '2026-01-01', to: '2026-01-31',
    account: 3, rows: [], duplicates: 0, gaps: [], stands: [],
  }],
};

const NO_CHECK: ConfirmationCheck = { problems: [], splits: [] };

/** Import mit Bestätigungen: die Datei conf.pdf ist eine Bestätigung, alle anderen Auszüge. */
function flowRendered({ item = CONFIRMATION, check = NO_CHECK }: {
  item?: ConfirmationItem;
  check?: ConfirmationCheck;
}) {
  const api = {
    start: vi.fn(async () => ({ importId: 'imp-1' })),
    addFile: vi.fn(async (_id: string, file: File) => (file.name === 'conf.pdf' ? confirmed(file.name, 'k1') : accepted(file.name))),
    removeFile: vi.fn(async () => {}),
    accounts: vi.fn(async () => []),
    preview: vi.fn(async () => STATEMENT_PLAN),
    group: vi.fn(),
    commit: vi.fn(async () => ({
      created: 0, linked: 0, skipped: 0, pairs: 0, balances: 0, conflicts: 0, deposits: 1,
      needsSplit: false, month: null, backupFile: 'backup.db', canUndo: true, canRedo: false,
    })),
    discard: vi.fn(async () => {}),
    acceptDraft: vi.fn(async () => {
      throw new Error('not called');
    }),
    confirmations: vi.fn(async () => ({ items: [item], targets: [] })),
    checkConfirmations: vi.fn(async () => check),
    removeConfirmation: vi.fn(async () => {}),
  };
  const onNavigate = vi.fn();
  const view = render(<StatementImport api={api} ledger={ledger} onNavigate={onNavigate} />);
  return { api, onNavigate, container: view.container };
}

async function uploadFlowFiles(user: ReturnType<typeof userEvent.setup>, withStatement: boolean) {
  if (withStatement) {
    await user.upload(pdfInput(), [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })]);
    await screen.findByText('a.pdf');
  }
  await user.upload(pdfInput(), [new File(['%PDF'], 'conf.pdf', { type: 'application/pdf' })]);
  await screen.findByText('conf.pdf');
}

function nextButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;
}

describe('StatementImport: Einlagebestätigungen im Ablauf', () => {
  test('only confirmations: Prüfen ohne Kontenschritt, Weiter nach gültiger Prüfung, Übernehmen mit Entscheidungen', async () => {
    const user = userEvent.setup();
    const { api, onNavigate } = flowRendered({});
    await uploadFlowFiles(user, false);

    await user.click(nextButton());
    expect(await screen.findByText(t('statements.confirmation.title', { n: 1 }))).toBeTruthy();
    expect(api.preview).not.toHaveBeenCalled();
    await waitFor(() => expect(nextButton().disabled).toBe(false));

    await user.click(nextButton());
    await user.click(screen.getByRole('button', { name: t('statements.commit.go') }));
    expect(api.commit).toHaveBeenCalledWith('imp-1', expect.objectContaining({
      confirmations: { k1: { as: 'new', name: 'Raisin 2031', mode: 'end' } },
    }));
    await user.click(await screen.findByRole('button', { name: t('statements.commit.toDeposits') }));
    expect(onNavigate).toHaveBeenCalledWith('deposits', expect.stringMatching(/^\d{4}-\d{2}$/));
  });

  test('Weiter bleibt gesperrt, solange die Zinsart fehlt, und wieder frei nach der Wahl', async () => {
    const user = userEvent.setup();
    flowRendered({ item: { ...CONFIRMATION, mode: null } });
    await uploadFlowFiles(user, false);

    await user.click(nextButton());
    expect(await screen.findByText(t('statements.confirmation.modeHint'))).toBeTruthy();
    expect(nextButton().disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: `${t('statements.confirmation.mode')}: ${t('statements.confirmation.modeChoose')}` }));
    await user.click(screen.getByRole('option', { name: t('deposits.mode.end') }));
    await waitFor(() => expect(nextButton().disabled).toBe(false));
  });

  test('a problem from the check keeps Weiter closed', async () => {
    const user = userEvent.setup();
    flowRendered({ check: { problems: [{ key: 'k1', reason: 'name_taken' }], splits: [] } });
    await uploadFlowFiles(user, false);

    await user.click(nextButton());
    expect(await screen.findByText(t('statements.confirmation.problem.name_taken'))).toBeTruthy();
    expect(nextButton().disabled).toBe(true);
  });

  test('mixed: confirmations stand above the statement review, which is blocked by a problem', async () => {
    const user = userEvent.setup();
    const { container } = flowRendered({ check: { problems: [{ key: 'k1', reason: 'name_taken' }], splits: [] } });
    await uploadFlowFiles(user, true);

    await user.click(nextButton());
    expect(await screen.findByText(t('statements.confirmation.title', { n: 1 }))).toBeTruthy();
    const section = container.querySelector('.confirmation-review')!;
    const foot = await waitFor(() => {
      const el = container.querySelector('.review-foot');
      if (el === null) throw new Error('review not shown yet');
      return el;
    });
    expect(section.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((foot.querySelector('.btn.primary') as HTMLButtonElement).disabled).toBe(true);
  });

  test('mixed: Zurück aus Übernehmen behält die Eingaben', async () => {
    const user = userEvent.setup();
    const { container } = flowRendered({});
    await uploadFlowFiles(user, true);

    await user.click(nextButton());
    const name = await screen.findByLabelText(t('statements.confirmation.name'));
    await user.clear(name);
    await user.type(name, 'Eigener Name');
    const review = container.querySelector('.review-foot .btn.primary') as HTMLButtonElement;
    await waitFor(() => expect(review.disabled).toBe(false));
    await user.click(review);
    await user.click(await screen.findByRole('button', { name: t('import.back') }));

    expect((await screen.findByLabelText(t('statements.confirmation.name')) as HTMLInputElement).value).toBe('Eigener Name');
  });
});
