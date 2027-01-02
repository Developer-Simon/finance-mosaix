import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { ImportsApi } from '../../src/renderer/src/api/imports';
import type { StatementsApi } from '../../src/renderer/src/api/statements';
import type { AnonymizeBridge } from '../../src/renderer/src/anonymize/AnonymizeDialog';
import { ImportHub } from '../../src/renderer/src/import/ImportHub';
import { setLocale, t } from '../../src/renderer/src/i18n';
import { accounts, cats } from './fixtures';

const ledger = {
  categories: vi.fn(async () => structuredClone(cats)),
  accounts: vi.fn(async () => structuredClone(accounts)),
} as unknown as LedgerApi;

const importsApi = {
  upload: vi.fn(),
  preview: vi.fn(),
  commit: vi.fn(),
  discard: vi.fn(async () => {}),
} as unknown as ImportsApi;

const statementsApi = {
  start: vi.fn(),
  addFile: vi.fn(),
  removeFile: vi.fn(),
  accounts: vi.fn(async () => []),
  preview: vi.fn(),
  commit: vi.fn(),
  discard: vi.fn(async () => {}),
} as unknown as StatementsApi;

const api = {
  imports: () => importsApi,
  statements: () => statementsApi,
} as unknown as Api;

function fakeBridge(): AnonymizeBridge {
  return {
    anonymizeStatement: vi.fn(),
    anonymizeLeakReport: vi.fn(),
    anonymizeReveal: vi.fn(),
    anonymizeDiscard: vi.fn(),
    anonymizeOpenIssue: vi.fn(),
  } as unknown as AnonymizeBridge;
}

describe('ImportHub: Einstieg in den Anonymisierungs-Dialog', () => {
  test('the anonymize card is on the import start', async () => {
    const user = userEvent.setup();
    render(
      <ImportHub api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} anonymizeBridge={fakeBridge()} />,
    );

    const region = screen.getByRole('region', { name: t('import.anonymize.title') });
    const button = within(region).getByRole('button', { name: t('import.anonymize.button') });
    expect(button.classList.contains('btn')).toBe(true);
    expect(button.classList.contains('primary')).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(button);

    const dialog = await screen.findByRole('dialog', { name: 'Kontoauszug einsenden' });
    expect(within(dialog).getByRole('heading', { name: 'Kontoauszug einsenden' })).toBeTruthy();
  });

  test('ohne Bridge fehlt die Karte', async () => {
    render(<ImportHub api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} />);
    expect(screen.queryByRole('region', { name: t('import.anonymize.title') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('import.anonymize.button') })).toBeNull();
  });
});

test.each([
  ['en', 'Bank statements, deposit confirmations and broker documents, several at once'],
  ['de', 'Kontoauszüge, Einlagebestätigungen und Broker-Belege, mehrere gleichzeitig'],
] as const)('the PDF entry names broker documents (%s)', (locale, hint) => {
  setLocale(locale);
  render(<ImportHub api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} />);
  expect(screen.getByText(hint)).toBeTruthy();
});
