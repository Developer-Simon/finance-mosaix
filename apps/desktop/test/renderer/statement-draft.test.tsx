import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { StatementDraft, StatementsApi, UploadedStatement } from '../../src/renderer/src/api/statements';
import { StatementImport } from '../../src/renderer/src/statements/StatementImport';
import { t } from '../../src/renderer/src/i18n';
import { formatEuro } from '../../src/renderer/src/reports/format';

const ledger = {
  categories: vi.fn(async () => []),
  accounts: vi.fn(async () => []),
} as unknown as LedgerApi;

// Anfangssaldo 1.000,00 plus Umsätze 190,00 ergibt 1.190,00; der Auszug nennt 1.200,00.
const DRAFT: StatementDraft = {
  sha256: 'abc',
  accounts: [
    {
      iban: 'DE00',
      name: 'Girokonto',
      from: '2026-01-01',
      to: '2026-01-31',
      lines: 3,
      openingCents: 100000,
      closingCents: 120000,
      sumCents: 19000,
    },
  ],
};

const ACCOUNTS = [{ iban: 'DE00', name: 'Girokonto', from: '2026-01-01', to: '2026-01-31', lines: 3 }];

function rejectedWithDraft(fileName: string): UploadedStatement {
  return {
    fileName,
    accepted: false,
    accounts: [],
    rejection: { reason: 'balance_mismatch', page: null, line: null },
    draft: DRAFT,
    confirmation: null, document: null,
  };
}

function rendered(addFileImpl: StatementsApi['addFile'], acceptDraftImpl: StatementsApi['acceptDraft']) {
  const api = {
    start: vi.fn(async () => ({ importId: 'imp-1' })),
    addFile: vi.fn(addFileImpl),
    removeFile: vi.fn(async () => {}),
    accounts: vi.fn(async () => []),
    preview: vi.fn(),
    group: vi.fn(),
    commit: vi.fn(),
    discard: vi.fn(async () => {}),
    acceptDraft: vi.fn(acceptDraftImpl),
    confirmations: vi.fn(async () => ({ items: [], targets: [] })),
    checkConfirmations: vi.fn(async () => ({ problems: [], splits: [] })),
    removeConfirmation: vi.fn(async () => {}),
    documentAccounts: vi.fn(async () => ({ depots: [], interest: [] })),
    documentPlan: vi.fn(),
    removeDocument: vi.fn(async () => {}),
  };
  render(<StatementImport api={api} ledger={ledger} onNavigate={vi.fn()} />);
  return api;
}

function pdfInput() {
  return screen.getByLabelText(t('statements.choose'));
}

async function uploadDraftFile(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(pdfInput(), [new File(['%PDF'], 'draft.pdf', { type: 'application/pdf' })]);
  await screen.findByText('draft.pdf');
  const list = screen.getByRole('list', { name: t('statements.list') });
  return within(list).getByText('draft.pdf').closest('li') as HTMLElement;
}

describe('StatementImport: Salden korrigieren', () => {
  test('a rejected file with a draft offers to correct the balances', async () => {
    const user = userEvent.setup();
    rendered(async () => rejectedWithDraft('draft.pdf'), async () => {
      throw new Error('not called');
    });

    const row = await uploadDraftFile(user);
    await user.click(within(row).getByRole('button', { name: t('statements.draft.fix') }));

    const opening = within(row).getByLabelText(t('statements.draft.opening')) as HTMLInputElement;
    const closing = within(row).getByLabelText(t('statements.draft.closing')) as HTMLInputElement;
    expect(opening.value).toBe('1.000,00');
    expect(closing.value).toBe('1.200,00');
    expect(within(row).getByText('Girokonto')).toBeTruthy();
    expect(within(row).getByText('DE00')).toBeTruthy();
    expect(within(row).getByText(
      t('statements.draft.hint', {
        sum: formatEuro(19000),
        computed: formatEuro(119000),
        closing: formatEuro(120000),
      }),
    )).toBeTruthy();
  });

  test('accepting corrected balances replaces the rejected row', async () => {
    const user = userEvent.setup();
    const api = rendered(
      async () => rejectedWithDraft('draft.pdf'),
      async () => ({ fileName: 'draft.pdf', accepted: true, accounts: ACCOUNTS, rejection: null, draft: null, confirmation: null, document: null }),
    );

    const row = await uploadDraftFile(user);
    await user.click(within(row).getByRole('button', { name: t('statements.draft.fix') }));

    const closing = within(row).getByLabelText(t('statements.draft.closing'));
    await user.clear(closing);
    await user.type(closing, '1190,00');
    await user.click(within(row).getByRole('button', { name: t('statements.draft.accept') }));

    expect(api.acceptDraft).toHaveBeenCalledWith('imp-1', 'abc', {
      DE00: { openingCents: 100000, closingCents: 119000 },
    });

    const list = screen.getByRole('list', { name: t('statements.list') });
    const replaced = within(list).getByText('draft.pdf').closest('li') as HTMLElement;
    expect(replaced.classList.contains('rejected')).toBe(false);
    expect(within(replaced).queryByRole('button', { name: t('statements.draft.fix') })).toBeNull();
    expect(within(replaced).getByText('Girokonto')).toBeTruthy();
  });

  test('an invalid amount blocks accepting', async () => {
    const user = userEvent.setup();
    const api = rendered(async () => rejectedWithDraft('draft.pdf'), async () => {
      throw new Error('not called');
    });

    const row = await uploadDraftFile(user);
    await user.click(within(row).getByRole('button', { name: t('statements.draft.fix') }));

    const opening = within(row).getByLabelText(t('statements.draft.opening'));
    await user.clear(opening);
    await user.type(opening, 'abc');

    const accept = within(row).getByRole('button', { name: t('statements.draft.accept') }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    await user.click(accept);
    expect(api.acceptDraft).not.toHaveBeenCalled();
  });
  test('the quick buttons calculate the opening or the closing balance', async () => {
    const user = userEvent.setup();
    rendered(async () => rejectedWithDraft('draft.pdf'), async () => {
      throw new Error('not called');
    });

    const row = await uploadDraftFile(user);
    await user.click(within(row).getByRole('button', { name: t('statements.draft.fix') }));
    const opening = within(row).getByLabelText(t('statements.draft.opening')) as HTMLInputElement;
    const closing = within(row).getByLabelText(t('statements.draft.closing')) as HTMLInputElement;

    // Endsaldo 1.200,00 minus Umsätze 190,00
    await user.click(within(row).getByRole('button', { name: t('statements.draft.calcOpening') }));
    expect(opening.value).toBe('1.010,00');
    expect((within(row).getByRole('button', { name: t('statements.draft.calcOpening') }) as HTMLButtonElement).disabled).toBe(true);

    // Anfangssaldo 1.010,00 plus Umsätze 190,00 ergibt wieder 1.200,00; danach Anfangssaldo ändern und Ende berechnen.
    await user.clear(opening);
    await user.type(opening, '1000,00');
    await user.click(within(row).getByRole('button', { name: t('statements.draft.calcClosing') }));
    expect(closing.value).toBe('1.190,00');
  });
});
