import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { ImportSession, ImportsApi, PortfolioReview, PositionReview, QuantityRow } from '../../src/renderer/src/api/imports';
import { ApiError } from '../../src/renderer/src/api/client';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { ImportScreen } from '../../src/renderer/src/import/ImportScreen';
import { accounts, cats } from './fixtures';

const UNITS = 100_000_000;

const session: ImportSession = {
  importId: 'imp-1',
  fileName: 'Haushalt.xlsx',
  sheets: [{ name: 'Juni 2026', month: '2026-06', hidden: false, rows: 2, issues: [] }],
  skipped: [],
  columns: [],
  accounts: [{ name: null, target: { accountId: 1 }, source: 'default' }],
  bankAccounts: [],
  deposits: [],
  depositOptions: [],
  savingsOptions: [],
  positions: [{ key: 'alpha', name: 'Alpha', code: null, sheets: ['Juni 2026'], target: { securityId: 5 }, source: 'saved' }],
  securityOptions: [{ id: 5, name: 'MSCI World' }],
  depotOptions: [],
};

/** Session ohne Excel-Depot: der Schritt Depot entfällt. */
const sessionWithoutPositions: ImportSession = { ...session, positions: [] };

const ledger = {
  categories: vi.fn(async () => structuredClone(cats)),
  accounts: vi.fn(async () => structuredClone(accounts)),
} as unknown as LedgerApi;

const quantity: QuantityRow = {
  key: 'q-alpha', month: '2026-03', side: 'buy', from: 0, to: 10 * UNITS, rest: 10 * UNITS,
  priceMicro: 1_000_000, amountCents: 10_000, evidence: [], note: null,
  defaultAction: null, allowed: ['leave'],
};

function position(name: string, over: Partial<PositionReview> = {}): PositionReview {
  return { id: name.toLowerCase(), name, opening: null, openingMove: null, quantities: [quantity], prices: [], problem: null, ...over };
}

function review(name: string): PortfolioReview {
  return { positions: [position(name)], trades: 0, prices: 0 };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function fakeApi(over: Partial<ImportsApi> & { session?: ImportSession } = {}): ImportsApi {
  const { session: start = session, ...rest } = over;
  return {
    upload: vi.fn(async () => structuredClone(start)),
    // Ein leeres Blatt genügt: der Abgleich zeigt sonst keinen Weiter-Knopf.
    preview: vi.fn(async () => ({
      sheets: [{
        sheet: 'Juni 2026', month: '2026-06', rows: [], balances: [], deposits: [],
        counts: { new: 0, unchanged: 0, excel_changed: 0, app_changed: 0, conflict: 0, missing_in_excel: 0, ignored: 0 },
      }],
    })),
    portfolio: vi.fn(async () => review('Alpha')),
    commit: vi.fn(async () => ({
      created: 0, updated: 0, deleted: 0, ignored: 0, skipped: 0, balances: 0, deposits: 0, trades: 0, prices: 0,
      backupFile: 'backup.db', canUndo: false, canRedo: false,
    })),
    discard: vi.fn(async () => {}),
    ...rest,
  } as unknown as ImportsApi;
}

/** Öffnet den Assistenten, lädt die Datei hoch und geht bis zum Abgleich weiter. */
async function openReview(api: ImportsApi) {
  const user = userEvent.setup();
  render(<ImportScreen api={api} ledger={ledger} bookId="privat" onNavigate={vi.fn()} />);
  await user.upload(screen.getByLabelText('Excel-Datei wählen …'), new File(['PK\u0003\u0004'], 'Haushalt.xlsx'));
  await screen.findByRole('heading', { name: 'Blätter' });
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  await waitFor(() => expect(api.preview).toHaveBeenCalled());
  await screen.findByRole('button', { name: 'Weiter' });
  return user;
}

/** Schrittleiste als Liste der Bezeichnungen. */
const stepLabels = () => Array.from(document.querySelectorAll('.steps li')).map((li) => li.textContent);

describe('ImportScreen: Depot-Schritt im Ablauf', () => {
  test('ohne Excel-Depot gibt es vier Schritte und keinen Aufruf von portfolio', async () => {
    const api = fakeApi({ session: sessionWithoutPositions });
    const user = await openReview(api);
    expect(stepLabels()).toHaveLength(4);
    expect(stepLabels()).not.toContain('Depot');
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('button', { name: /Änderungen übernehmen/ });
    expect(api.portfolio).not.toHaveBeenCalled();
  });

  test('mit Excel-Depot gibt es fünf Schritte; Weiter im Abgleich ruft portfolio, die Vorschau bekommt keine positions', async () => {
    const api = fakeApi();
    const user = await openReview(api);
    expect(stepLabels()).toHaveLength(5);
    expect(stepLabels()[3]).toBe('4Depot');
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('region', { name: 'Alpha' });
    expect(api.portfolio).toHaveBeenCalledWith('imp-1', expect.objectContaining({
      positions: { alpha: { securityId: 5 } },
      portfolioDecisions: {},
    }));
    expect(api.preview).not.toHaveBeenCalledWith('imp-1', expect.objectContaining({ positions: expect.anything() }));
    expect(api.preview).not.toHaveBeenCalledWith('imp-1', expect.objectContaining({ portfolioDecisions: expect.anything() }));
  });

  test('Zurück führt zum Abgleich; nur die Antwort auf die letzte Anfrage bleibt stehen', async () => {
    const first = deferred<PortfolioReview>();
    const second = deferred<PortfolioReview>();
    const api = fakeApi({
      portfolio: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise) as ImportsApi['portfolio'],
    });
    const user = await openReview(api);
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await user.click(await screen.findByRole('button', { name: 'Zurück' }));
    await screen.findByRole('button', { name: 'Weiter' });
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(api.portfolio).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.resolve(review('Beta'));
    });
    await screen.findByRole('region', { name: 'Beta' });
    await act(async () => {
      first.resolve(review('Alpha'));
    });
    expect(screen.queryByRole('region', { name: 'Alpha' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Beta' })).toBeTruthy();
  });

  test('schlägt die letzte Anfrage fehl, bleibt die alte Liste stehen und Weiter ist gesperrt', async () => {
    const api = fakeApi({
      portfolio: vi.fn()
        .mockResolvedValueOnce(review('Alpha'))
        .mockRejectedValueOnce(new Error('boom')) as ImportsApi['portfolio'],
    });
    const user = await openReview(api);
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('region', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: 'Alle lassen' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('region', { name: 'Alpha' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', true);
  });

  test('commit bekommt positions und die Depot-Entscheidungen', async () => {
    const api = fakeApi();
    const user = await openReview(api);
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('region', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: 'Alle lassen' }));
    await waitFor(() => expect(api.portfolio).toHaveBeenLastCalledWith('imp-1', expect.objectContaining({
      portfolioDecisions: { 'q-alpha': 'leave' },
    })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Weiter' })).toHaveProperty('disabled', false));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await user.click(await screen.findByRole('button', { name: /Änderungen übernehmen/ }));
    await waitFor(() => expect(api.commit).toHaveBeenCalledWith('imp-1', expect.objectContaining({
      positions: { alpha: { securityId: 5 } },
      portfolioDecisions: { 'q-alpha': 'leave' },
    })));
  });
});

describe('ImportScreen: nach einem Fehler', () => {
  async function toCommit(api: ImportsApi) {
    const user = await openReview(api);
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('region', { name: 'Alpha' });
    await user.click(screen.getByRole('button', { name: /Alpha, Stückzahl März 2026/ }));
    await user.click(screen.getByRole('option', { name: 'Lassen' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Weiter' }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
    await screen.findByRole('button', { name: /Änderungen übernehmen/ });
    return user;
  }

  test('Zurück im Schritt Übernehmen führt zum Depot und behält die Wahl', async () => {
    const api = fakeApi({ commit: vi.fn(async () => { throw new ApiError(409, 'duplicate_name', 'exists'); }) });
    const user = await toCommit(api);
    await user.click(screen.getByRole('button', { name: /Änderungen übernehmen/ }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await screen.findByRole('region', { name: 'Alpha' });
    expect(screen.getByRole('button', { name: /Alpha, Stückzahl März 2026/ }).textContent).toContain('Lassen');
  });

  test('ist die Sitzung weg, wird die Datei neu geladen und mit denselben Wahlen übernommen', async () => {
    const commit = vi.fn()
      .mockRejectedValueOnce(new ApiError(404, 'import_not_found', 'gone'))
      .mockResolvedValue({
        created: 0, updated: 0, deleted: 0, ignored: 0, skipped: 0, balances: 0, deposits: 0, trades: 0, prices: 0,
        backupFile: 'backup.db', canUndo: false, canRedo: false,
      });
    const upload = vi.fn()
      .mockResolvedValueOnce(structuredClone(session))
      .mockResolvedValue({ ...structuredClone(session), importId: 'imp-2' });
    const api = fakeApi({ commit, upload });
    const user = await toCommit(api);
    await user.click(screen.getByRole('button', { name: /Änderungen übernehmen/ }));
    await screen.findByText('Import abgeschlossen');
    expect(upload).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenLastCalledWith('imp-2', expect.objectContaining({ portfolioDecisions: { 'q-alpha': 'leave' } }));
  });
});
