import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { StatementsApi, UploadedStatement } from '../../src/renderer/src/api/statements';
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
