import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { ImportsApi } from '../../src/renderer/src/api/imports';
import type { AnonymizeBridge } from '../../src/renderer/src/anonymize/AnonymizeDialog';
import { ImportScreen } from '../../src/renderer/src/import/ImportScreen';
import { t } from '../../src/renderer/src/i18n';
import { accounts, cats } from './fixtures';

const ledger = {
  categories: vi.fn(async () => structuredClone(cats)),
  accounts: vi.fn(async () => structuredClone(accounts)),
} as unknown as LedgerApi;

const api = {
  upload: vi.fn(),
  preview: vi.fn(),
  commit: vi.fn(),
  discard: vi.fn(async () => {}),
} as unknown as ImportsApi;

function fakeBridge(): AnonymizeBridge {
  return {
    anonymizeStatement: vi.fn(),
    anonymizeLeakReport: vi.fn(),
    anonymizeReveal: vi.fn(),
    anonymizeDiscard: vi.fn(),
    anonymizeOpenIssue: vi.fn(),
  } as unknown as AnonymizeBridge;
}

describe('ImportScreen: Einstieg in den Anonymisierungs-Dialog', () => {
  test('mit Bridge zeigt der Dateischritt eine Karte, Klick öffnet den Dialog', async () => {
    const user = userEvent.setup();
    render(
      <ImportScreen api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} anonymizeBridge={fakeBridge()} />,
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

  test('ohne Bridge fehlt die Karte', () => {
    render(<ImportScreen api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} />);

    expect(screen.queryByRole('region', { name: t('import.anonymize.title') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('import.anonymize.button') })).toBeNull();
  });
});
