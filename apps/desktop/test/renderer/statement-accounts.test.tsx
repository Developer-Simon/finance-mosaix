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
  return { fileName, accepted: true, accounts: ACCOUNTS, rejection: null, draft: null };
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
  return screen.getByText(iban, { exact: false, selector: 'span' }).closest('li') as HTMLElement;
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

const DEPOT: StatementAccountProposal = {
  iban: 'DE33',
  name: 'Depot',
  institution: 'Bank',
  kind: 'broker_cash',
  bankAccountId: null,
  bank: { create: { name: 'Depot', kind: 'broker_cash' } },
  account: null,
  accountByKind: { giro: null, savings: 'new:Tagesgeld', broker_cash: null },
  withoutIban: [{ id: 7, name: 'Excel Depot', accountId: 4 }],
  banks: [{ name: 'Excel Depot', accountId: 4 }],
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

describe('StatementImport: Konten-Schritt', () => {
  test('settled accounts skip the mapping step', async () => {
    const user = userEvent.setup();
    const api = rendered([SETTLED]);

    await uploadAndNext(user);

    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {}));
    expect(screen.queryByRole('heading', { name: t('statements.accounts.title') })).toBeNull();
  });

  test('savings are preset to a new ledger account, an open giro choice blocks Next', async () => {
    const user = userEvent.setup();
    const api = rendered([SAVINGS, GIRO]);

    await uploadAndNext(user);

    const savings = rowOf('DE11');
    expect(within(savings).getByRole('button', { name: 'Buchungskonto: Neu anlegen als …' })).toBeTruthy();
    expect((within(savings).getByRole('textbox', { name: t('import.account.name') }) as HTMLInputElement).value).toBe('Tagesgeld');

    const next = () => screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;
    expect(next().disabled).toBe(true);

    const giro = rowOf('DE22');
    await user.click(within(giro).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Auswahl …' }));
    expect(next().disabled).toBe(true);

    await user.click(within(giro).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    expect(next().disabled).toBe(false);

    await user.click(next());
    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
    expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE11: { bank: { create: { name: 'Bank Tagesgeld', kind: 'savings' } }, account: 'new:Tagesgeld' },
      DE22: { bank: { create: { name: 'Bank Girokonto', kind: 'giro' } }, account: 3 },
    });
  });

  test('choosing an Excel bank account locks its ledger account', async () => {
    const user = userEvent.setup();
    const api = rendered([DEPOT]);

    await uploadAndNext(user);

    const depot = rowOf('DE33');
    expect(within(depot).queryByRole('button', { name: /^Buchungskonto:/ })).not.toBeNull();

    await user.click(within(depot).getByRole('button', { name: /^Bankkonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Excel Depot' }));

    expect(within(depot).queryByRole('button', { name: /^Buchungskonto:/ })).toBeNull();
    expect(within(depot).getByText(`${t('statements.accounts.locked')}: Verrechnung`)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE33: { bank: { bankAccountId: 7 }, account: 4 },
    }));
  });

  test('"Wie Bankkonto" names the new ledger account like the bank account', async () => {
    const user = userEvent.setup();
    const api = rendered([GIRO]);

    await uploadAndNext(user);

    const giro = rowOf('DE22');
    await user.click(within(giro).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: /^Wie Bankkonto \(Bank Girokonto\)/ }));
    await user.click(screen.getByRole('button', { name: t('import.next') }));

    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE22: { bank: { create: { name: 'Bank Girokonto', kind: 'giro' } }, account: 'new:Bank Girokonto' },
    }));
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
      DE11: { bank: { create: { name: 'Bank Tagesgeld', kind: 'savings' } }, account: 'new:Tagesgeld' },
      DE22: { ignore: true },
    }));
  });

  test('the detected kind is preset and sent with the choice', async () => {
    const user = userEvent.setup();
    const api = rendered([GIRO]);

    await uploadAndNext(user);

    const giro = rowOf('DE22');
    expect(within(giro).getByRole('button', { name: 'Art: Girokonto' })).toBeTruthy();

    await user.click(within(giro).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    await user.click(screen.getByRole('button', { name: t('import.next') }));

    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE22: { bank: { create: { name: 'Bank Girokonto', kind: 'giro' } }, account: 3 },
    }));
  });

  test('an open kind blocks Next until chosen', async () => {
    const user = userEvent.setup();
    const api = rendered([OPEN_KIND]);

    await uploadAndNext(user);

    const row = rowOf('DE44');
    expect(within(row).getByRole('button', { name: `Art: ${t('statements.accounts.kindChoose')}` })).toBeTruthy();
    const next = () => screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;

    await user.click(within(row).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    expect(next().disabled).toBe(true);

    await user.click(within(row).getByRole('button', { name: /^Art:/ }));
    await user.click(screen.getByRole('option', { name: 'Girokonto' }));
    expect(next().disabled).toBe(false);

    await user.click(next());
    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE44: { bank: { create: { name: 'Bank Konto', kind: 'giro' } }, account: 3 },
    }));
  });

  test('changing the kind moves the ledger account, a manual choice stays', async () => {
    const user = userEvent.setup();
    rendered([OPEN_KIND]);

    await uploadAndNext(user);

    const row = rowOf('DE44');
    await user.click(within(row).getByRole('button', { name: /^Art:/ }));
    await user.click(screen.getByRole('option', { name: 'Girokonto' }));
    expect(within(row).getByRole('button', { name: 'Buchungskonto: Giro' })).toBeTruthy();

    await user.click(within(row).getByRole('button', { name: /^Art:/ }));
    await user.click(screen.getByRole('option', { name: 'Tagesgeld' }));
    expect(within(row).getByRole('button', { name: 'Buchungskonto: Neu anlegen als …' })).toBeTruthy();

    await user.click(within(row).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Verrechnung' }));
    await user.click(within(row).getByRole('button', { name: /^Art:/ }));
    await user.click(screen.getByRole('option', { name: 'Verrechnungskonto' }));
    expect(within(row).getByRole('button', { name: 'Buchungskonto: Verrechnung' })).toBeTruthy();
  });

  test('an existing bank account shows no kind', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_BANK]);

    await uploadAndNext(user);

    const row = rowOf('DE22');
    expect(within(row).queryByRole('button', { name: /^Art:/ })).toBeNull();

    await user.click(within(row).getByRole('button', { name: /^Buchungskonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    await user.click(screen.getByRole('button', { name: t('import.next') }));

    await vi.waitFor(() => expect(api.preview).toHaveBeenCalledWith('imp-1', {
      DE22: { bank: { bankAccountId: 1 }, account: 3 },
    }));
  });
});
