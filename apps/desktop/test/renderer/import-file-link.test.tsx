import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { ImportsApi } from '../../src/renderer/src/api/imports';
import type { AnonymizeBridge } from '../../src/renderer/src/anonymize/AnonymizeDialog';
import { ImportScreen } from '../../src/renderer/src/import/ImportScreen';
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

const LINK = 'Deine Bank wird nicht erkannt? Auszug einsenden';

describe('ImportScreen: Einstieg in den Anonymisierungs-Dialog', () => {
  test('mit Bridge zeigt der Dateischritt den Link, Klick öffnet den Dialog', async () => {
    const user = userEvent.setup();
    render(
      <ImportScreen api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} anonymizeBridge={fakeBridge()} />,
    );

    const link = screen.getByRole('button', { name: LINK });
    expect(link.classList.contains('btn')).toBe(true);
    expect(link.classList.contains('primary')).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(link);

    const dialog = await screen.findByRole('dialog', { name: 'Kontoauszug einsenden' });
    expect(within(dialog).getByRole('heading', { name: 'Kontoauszug einsenden' })).toBeTruthy();
  });

  test('ohne Bridge ist der Link nicht im DOM', () => {
    render(<ImportScreen api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} />);

    expect(screen.queryByRole('button', { name: LINK })).toBeNull();
    expect(screen.queryByText(LINK)).toBeNull();
  });
});
