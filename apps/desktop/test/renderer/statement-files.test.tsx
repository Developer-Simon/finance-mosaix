import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { StatementsApi, UploadedStatement } from '../../src/renderer/src/api/statements';
import { StatementImport } from '../../src/renderer/src/statements/StatementImport';
import { t } from '../../src/renderer/src/i18n';

const ledger = {
  categories: vi.fn(async () => []),
  accounts: vi.fn(async () => []),
} as unknown as LedgerApi;

const ACCOUNTS = [{ iban: 'DE00', name: 'Girokonto', from: '2026-01-01', to: '2026-01-31', lines: 3 }];

function accepted(fileName: string): UploadedStatement {
  return { fileName, accepted: true, accounts: ACCOUNTS, rejection: null, draft: null };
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
        return { fileName: 'b.pdf', accepted: false, accounts: [], rejection: { reason: 'unreadable_line', page: 2, line: 5 }, draft: null };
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
});
