import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { Account } from '@mosaix/core';
import type { StatementAccountProposal } from '@mosaix/core/statements';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { StatementsApi, UploadedStatement } from '../../src/renderer/src/api/statements';
import { StatementImport } from '../../src/renderer/src/statements/StatementImport';
import { t } from '../../src/renderer/src/i18n';

const ACCOUNTS = [{ iban: 'DE00', name: 'Girokonto', from: '2026-01-01', to: '2026-01-31', lines: 3 }];

function accepted(fileName: string): UploadedStatement {
  return { fileName, accepted: true, accounts: ACCOUNTS, rejection: null, draft: null, confirmation: null, document: null };
}

const LEDGER: Account[] = [
  { id: 3, name: 'Giro', archived: false },
  { id: 4, name: 'Verrechnung', archived: false },
];

function rendered(proposals: StatementAccountProposal[]) {
  const api = {
    start: vi.fn(async () => ({ importId: 'imp-1' })),
    addFile: vi.fn(async (_id: string, file: File) => accepted(file.name)),
    removeFile: vi.fn(async () => {}),
    accounts: vi.fn(async () => proposals),
    preview: vi.fn(async () => ({ statements: [], omitted: [], transferCategoryId: null })),
    documentPlan: vi.fn(async () => ({ securities: [], depots: [], entries: [], known: 0, holdings: [], interest: [], rowLinks: [], open: [], counts: { trades: 0, prices: 0, rates: 0 } })),
    commit: vi.fn(),
    discard: vi.fn(async () => {}),
  };
  const ledger = {
    categories: vi.fn(async () => []),
    accounts: vi.fn(async () => LEDGER),
  } as unknown as LedgerApi;
  render(<StatementImport api={api as unknown as StatementsApi} ledger={ledger} onNavigate={vi.fn()} />);
  return api;
}

async function uploadAndNext(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(screen.getByLabelText(t('statements.choose')), new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
  await screen.findByText('a.pdf');
  await user.click(screen.getByRole('button', { name: t('import.next') }));
}

/** Zeile eines Auszugskontos, über die IBAN in der Beschriftung gefunden. */
function rowOf(iban: string): HTMLElement {
  return screen.getByText(iban, { exact: false, selector: 'span' }).closest('tr') as HTMLElement;
}

const SETTLED: StatementAccountProposal = {
  iban: 'DE00',
  name: 'Girokonto',
  institution: 'Bank',
  kind: 'giro',
  bankAccountId: 1,
  bank: { bankAccountId: 1 },
  account: 3,
  accountByKind: { giro: 3, savings: 'new:Tagesgeld', broker_cash: 3 },
  withoutIban: [],
  banks: [],
  settled: true,
};

/** Neues Sparkonto, Buchungskonto ist ein neues Konto gleichen Namens. */
const SAVINGS: StatementAccountProposal = {
  iban: 'DE11',
  name: 'Tagesgeld',
  institution: 'Bank',
  kind: 'savings',
  bankAccountId: null,
  bank: { create: { name: 'Bank Tagesgeld', kind: 'savings' } },
  account: 'new:Tagesgeld',
  accountByKind: { giro: 'new:Bank', savings: 'new:Tagesgeld', broker_cash: 'new:Bank' },
  withoutIban: [],
  banks: [],
  settled: false,
};

/** Neues Girokonto ohne Vorauswahl. */
const GIRO: StatementAccountProposal = {
  iban: 'DE22',
  name: 'Girokonto',
  institution: 'Bank',
  kind: 'giro',
  bankAccountId: null,
  bank: { create: { name: 'Bank Girokonto', kind: 'giro' } },
  account: null,
  accountByKind: { giro: null, savings: 'new:Tagesgeld', broker_cash: null },
  withoutIban: [],
  banks: [],
  settled: false,
};

/** Neues Bankkonto, dessen Art der Auszug nicht erkennen lässt. */
const OPEN_KIND: StatementAccountProposal = {
  iban: 'DE44',
  name: 'Konto',
  institution: 'Bank',
  kind: null,
  bankAccountId: null,
  bank: { create: { name: 'Bank Konto', kind: null } },
  account: null,
  accountByKind: { giro: 3, savings: 'new:Tagesgeld', broker_cash: null },
  withoutIban: [],
  banks: [],
  settled: false,
};

/** Bekanntes Bankkonto über die IBAN, das noch kein Buchungskonto hat. */
const KNOWN_BANK: StatementAccountProposal = {
  ...GIRO,
  bankAccountId: 1,
  bank: { bankAccountId: 1 },
};

/** Excel-Bankkonto ohne IBAN, das schon Konto 4 hat. Zwei IBANs können dasselbe wählen. */
function excelDepot(iban: string, name: string): StatementAccountProposal {
  return {
    iban,
    name,
    institution: 'Bank',
    kind: 'giro',
    bankAccountId: null,
    bank: { create: { name, kind: 'giro' } },
    account: null,
    accountByKind: { giro: null, savings: null, broker_cash: null },
    withoutIban: [{ id: 7, name: 'Excel Depot', accountId: 4 }],
    banks: [{ name: 'Excel Depot', accountId: 4 }],
    settled: false,
  };
}

describe('StatementImport: Konten-Schritt', () => {
  test('settled accounts skip the mapping step', async () => {
    const user = userEvent.setup();
    const api = rendered([SETTLED]);

    await uploadAndNext(user);

    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {}));
    expect(screen.queryByRole('heading', { name: t('statements.accounts.title') })).toBeNull();
  });

  test('one choice per IBAN, Next waits for all', async () => {
    const user = userEvent.setup();
    const api = rendered([SAVINGS, GIRO]);

    await uploadAndNext(user);

    // Das Sparkonto ist vorbelegt: neues Konto mit dem Namen aus dem Auszug.
    const savings = rowOf('DE11');
    expect((within(savings).getByRole('textbox', { name: t('statements.accounts.name') }) as HTMLInputElement).value).toBe('Tagesgeld');

    const next = () => screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;
    expect(next().disabled).toBe(true);

    const giro = rowOf('DE22');
    await user.click(within(giro).getByRole('button', { name: /^Konto:/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    expect(next().disabled).toBe(false);

    await user.click(next());
    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
    expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE11: { bank: { create: { name: 'Tagesgeld', kind: 'savings' } }, account: 'new:Tagesgeld' },
      DE22: { bank: { create: { name: 'Giro', kind: 'giro' } }, account: 3 },
    });
  });

  test('choosing the same existing bank account twice blocks Next', async () => {
    const user = userEvent.setup();
    rendered([excelDepot('DE33', 'Depot A'), excelDepot('DE55', 'Depot B')]);

    await uploadAndNext(user);

    const next = () => screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;
    // Beide wählen dasselbe vorhandene Bankkonto „Excel Depot“ (Konto Verrechnung).
    await user.click(within(rowOf('DE33')).getByRole('button', { name: /^Konto:/ }));
    await user.click(screen.getByRole('option', { name: 'Verrechnung' }));
    await user.click(within(rowOf('DE55')).getByRole('button', { name: /^Konto:/ }));
    // Geschlossene Menüs bleiben im DOM, das zuletzt geöffnete ist das letzte.
    await user.click(screen.getAllByRole('option', { name: 'Verrechnung' }).at(-1)!);

    expect(screen.getByRole('alert').textContent).toBe(t('statements.accounts.duplicate'));
    expect(next().disabled).toBe(true);

    // Die zweite IBAN bekommt ein anderes Konto, dann ist Weiter frei.
    await user.click(within(rowOf('DE55')).getByRole('button', { name: /^Konto:/ }));
    await user.click(screen.getAllByRole('option', { name: 'Giro' }).at(-1)!);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(next().disabled).toBe(false);
  });

  test('one of two accounts can be ignored, the last one cannot', async () => {
    const user = userEvent.setup();
    const api = rendered([SAVINGS, GIRO]);

    await uploadAndNext(user);

    const giro = rowOf('DE22');
    await user.click(within(giro).getByRole('button', { name: t('statements.accounts.ignore') }));
    const savings = rowOf('DE11');
    await user.click(within(savings).getByRole('button', { name: t('statements.accounts.ignore') }));
    expect(screen.getByRole('alert').textContent).toBe(t('statements.accounts.allIgnored'));
    expect((screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(within(savings).getByRole('button', { name: t('statements.accounts.take') }));
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE11: { bank: { create: { name: 'Tagesgeld', kind: 'savings' } }, account: 'new:Tagesgeld' },
      DE22: { ignore: true },
    }));
  });

  test('an open kind blocks Next until chosen', async () => {
    const user = userEvent.setup();
    const api = rendered([OPEN_KIND]);

    await uploadAndNext(user);

    const row = rowOf('DE44');
    const next = () => screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;

    await user.click(within(row).getByRole('button', { name: /^Konto:/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    expect(within(row).getByRole('button', { name: `Art: ${t('statements.accounts.kindChoose')}` })).toBeTruthy();
    expect(next().disabled).toBe(true);

    await user.click(within(row).getByRole('button', { name: /^Art:/ }));
    await user.click(screen.getByRole('option', { name: 'Girokonto' }));
    expect(next().disabled).toBe(false);

    await user.click(next());
    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE44: { bank: { create: { name: 'Giro', kind: 'giro' } }, account: 3 },
    }));
  });

  test('an existing bank account shows no kind', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_BANK]);

    await uploadAndNext(user);

    const row = rowOf('DE22');
    expect(within(row).queryByRole('button', { name: /^Art:/ })).toBeNull();

    await user.click(within(row).getByRole('button', { name: /^Konto:/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    await user.click(screen.getByRole('button', { name: t('import.next') }));

    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE22: { bank: { bankAccountId: 1 }, account: 3 },
    }));
  });
});
