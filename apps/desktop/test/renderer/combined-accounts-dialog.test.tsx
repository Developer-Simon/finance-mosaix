import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Account, BankAccount, BankAccountInput } from '@mosaix/core';
import { describe, expect, test, vi } from 'vitest';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { ApiError } from '../../src/renderer/src/api/client';
import { AccountsDialog } from '../../src/renderer/src/accounts/AccountsDialog';

/** Paar „Giro“ (Bankkonto „Girokonto“), Gruppe „Haushalt“ (zwei Bankkonten), Konto „Bargeld“ ohne Bankkonto. */
const ACCOUNTS: Account[] = [
  { id: 1, name: 'Giro', archived: false },
  { id: 2, name: 'Haushalt', archived: false },
  { id: 3, name: 'Bargeld', archived: false },
];

const BANKS: BankAccount[] = [
  { id: 10, name: 'Girokonto', iban: 'DE01', institution: 'Bank A', kind: 'giro', accountId: 1, sortOrder: 1, archived: false, rateMilli: null },
  { id: 11, name: 'Tagesgeld', iban: null, institution: null, kind: 'savings', accountId: 2, sortOrder: 2, archived: false, rateMilli: null },
  { id: 12, name: 'Zweitkonto', iban: 'DE02', institution: 'Bank B', kind: 'giro', accountId: 2, sortOrder: 3, archived: false, rateMilli: null },
  { id: 9, name: 'Ungebunden', iban: null, institution: null, kind: 'giro', accountId: null, sortOrder: 4, archived: false, rateMilli: null },
];

function fakeLedger(overrides: Partial<Record<keyof LedgerApi, unknown>> = {}) {
  const api = {
    accounts: vi.fn(async () => structuredClone(ACCOUNTS)),
    createAccount: vi.fn(async (input: { name: string }) => ({ id: 9, name: input.name, archived: false })),
    updateAccount: vi.fn(async (id: number) => ({ id, name: 'x', archived: false })),
    deleteAccount: vi.fn(async () => undefined),
    mergeAccount: vi.fn(async () => undefined),
    ...overrides,
  };
  return api as typeof api & LedgerApi;
}

function fakeBalances(overrides: Partial<Record<keyof BalancesApi, unknown>> = {}) {
  const api = {
    bankAccounts: vi.fn(async () => structuredClone(BANKS)),
    updateBankAccount: vi.fn(async (id: number) => ({ ...BANKS.find((bank) => bank.id === id) })),
    createBankAccount: vi.fn(async (input: { name: string }) => ({ id: 13, ...input })),
    orderBankAccounts: vi.fn(async () => structuredClone(BANKS)),
    mergePreview: vi.fn(async () => ({ differing: [{ month: '2026-01', sourceCents: 1000, targetCents: 2000 }] })),
    mergeBankAccount: vi.fn(async () => ({})),
    ...overrides,
  };
  return api as typeof api & BalancesApi;
}

function renderDialog(ledger: LedgerApi, balances: BalancesApi, onChanged = vi.fn()) {
  render(<AccountsDialog bookId="book" ledger={ledger} balances={balances} onClose={() => {}} onChanged={onChanged} />);
  return { onChanged };
}

describe('AccountsDialog (B1)', () => {
  test('a pair is one entry, a group lists the number of its bank accounts', async () => {
    renderDialog(fakeLedger(), fakeBalances());
    const pair = await screen.findByRole('listitem', { name: 'Giro' });
    expect(within(pair).getByText('Bank A · DE01')).toBeTruthy();
    const group = screen.getByRole('listitem', { name: 'Haushalt' });
    expect(within(group).getByText('2 Bankkonten')).toBeTruthy();
    const plain = screen.getByRole('listitem', { name: 'Bargeld' });
    expect(within(plain).getByText('Kein Bankkonto')).toBeTruthy();
  });

  test('renaming a pair sends one request to the account', async () => {
    const user = userEvent.setup();
    const ledger = fakeLedger();
    const balances = fakeBalances();
    renderDialog(ledger, balances);
    const row = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
    const name = within(row).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Hauptkonto{Enter}');
    await waitFor(() => expect(ledger.updateAccount).toHaveBeenCalledTimes(1));
    expect(ledger.updateAccount).toHaveBeenCalledWith(1, { name: 'Hauptkonto' });
    expect(balances.updateBankAccount).not.toHaveBeenCalled();
  });

  test('IBAN, institution and type of a pair go to the bank account', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    const row = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));

    const iban = within(row).getByRole('textbox', { name: 'IBAN' });
    await user.clear(iban);
    await user.type(iban, 'DE99{Enter}');
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(10, { iban: 'DE99' }));

    const institution = within(row).getByRole('textbox', { name: 'Institut' });
    await user.clear(institution);
    await user.type(institution, 'Bank C{Enter}');
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(10, { institution: 'Bank C' }));

    await user.click(within(row).getByRole('button', { name: /^Art:/ }));
    await user.click(screen.getByRole('option', { name: 'Tagesgeld' }));
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(10, { kind: 'savings' }));
  });

  test('a differing bank name is shown while editing', async () => {
    const user = userEvent.setup();
    renderDialog(fakeLedger(), fakeBalances());
    const row = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(row).getByText('Bankkonto: Girokonto')).toBeTruthy();
  });

  test('a taken name is reported with the name and the old value returns', async () => {
    const user = userEvent.setup();
    const ledger = fakeLedger({
      updateAccount: vi.fn(async () => {
        throw new ApiError(409, 'duplicate_name', 'duplicate');
      }),
    });
    renderDialog(ledger, fakeBalances());
    const row = await screen.findByRole('listitem', { name: 'Haushalt' });
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
    const name = within(row).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Bargeld{Enter}');

    const dialog = screen.getByRole('dialog', { name: 'Konten' });
    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', 'Der Name „Bargeld“ ist schon vergeben.');
    await waitFor(() => expect(name).toHaveProperty('value', 'Haushalt'));
  });

  test('deleting an account in use explains why and points to archiving', async () => {
    const user = userEvent.setup();
    const ledger = fakeLedger({
      deleteAccount: vi.fn(async () => {
        throw new ApiError(409, 'account_in_use', 'in use');
      }),
    });
    renderDialog(ledger, fakeBalances());
    const row = await screen.findByRole('listitem', { name: 'Bargeld' });
    await user.click(within(row).getByRole('button', { name: 'Löschen' }));
    const dialog = screen.getByRole('dialog', { name: 'Konten' });
    expect(await within(dialog).findByRole('alert')).toHaveProperty(
      'textContent',
      'Nicht löschbar: Es gibt noch Buchungen, Anfangskapital oder mehrere Bankkonten. Archivieren ist möglich.',
    );
    expect(ledger.deleteAccount).toHaveBeenCalledWith(3);
  });

  test('a new account is created with or without a bank account', async () => {
    const user = userEvent.setup();
    const ledger = fakeLedger();
    renderDialog(ledger, fakeBalances());
    const dialog = await screen.findByRole('dialog', { name: 'Konten' });
    const form = within(dialog).getByRole('form', { name: 'Neues Konto' });

    // Mit Bankkonto ist der Schalter an; Name, IBAN und Institut werden angelegt.
    const withBank = within(form).getByRole('switch', { name: 'Mit Bankkonto' });
    expect(withBank).toHaveProperty('checked', true);
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Sparkonto');
    await user.type(within(form).getByRole('textbox', { name: 'IBAN' }), 'DE77');
    await user.type(within(form).getByRole('textbox', { name: 'Institut' }), 'Bank C');
    await user.click(within(form).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(ledger.createAccount).toHaveBeenCalledTimes(1));
    expect(ledger.createAccount).toHaveBeenLastCalledWith({
      name: 'Sparkonto',
      bank: { iban: 'DE77', institution: 'Bank C', kind: 'giro' },
    });

    // Ohne Bankkonto: der Schalter aus, nur der Name wird gesendet.
    await user.click(withBank);
    expect(within(form).queryByRole('textbox', { name: 'IBAN' })).toBeNull();
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Bargeld2');
    await user.click(within(form).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(ledger.createAccount).toHaveBeenCalledTimes(2));
    expect(ledger.createAccount).toHaveBeenLastCalledWith({ name: 'Bargeld2' });
  });

  test('adding a bank account to a plain account presets its name, a second one needs a name', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);

    // Konto ohne Bankkonto: der Name ist mit dem Kontonamen belegt.
    const plain = await screen.findByRole('listitem', { name: 'Bargeld' });
    await user.click(within(plain).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(plain).getByRole('button', { name: 'Bankkonto hinzufügen' }));
    const plainForm = within(plain).getByRole('form', { name: 'Bankkonto hinzufügen' });
    expect(within(plainForm).getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'Bargeld');
    await user.click(within(plainForm).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(balances.createBankAccount).toHaveBeenCalledTimes(1));
    expect(balances.createBankAccount).toHaveBeenLastCalledWith({
      name: 'Bargeld', iban: null, institution: null, kind: 'giro', accountId: 3,
    });

    // Gruppe: das zweite Bankkonto startet ohne Namen und braucht einen.
    const group = screen.getByRole('listitem', { name: 'Haushalt' });
    await user.click(within(group).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(group).getByRole('button', { name: 'Bankkonto hinzufügen' }));
    const groupForm = within(group).getByRole('form', { name: 'Bankkonto hinzufügen' });
    const groupName = within(groupForm).getByRole('textbox', { name: 'Name' });
    expect(groupName).toHaveProperty('value', '');
    expect(within(groupForm).getByRole('button', { name: 'Anlegen' })).toHaveProperty('disabled', true);
    await user.type(groupName, 'Drittkonto');
    await user.click(within(groupForm).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(balances.createBankAccount).toHaveBeenCalledTimes(2));
    expect(balances.createBankAccount).toHaveBeenLastCalledWith({
      name: 'Drittkonto', iban: null, institution: null, kind: 'giro', accountId: 2,
    });
  });

  test('detaching clears the assignment', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    const row = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(row).getByRole('button', { name: 'Bankkonto lösen' }));
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(10, { accountId: null }));
  });
});

describe('AccountsDialog: Gruppen, Ohne Zuordnung, Reihenfolge', () => {
  test('a group lists its bank accounts with their own actions', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    await screen.findByRole('listitem', { name: 'Haushalt' });
    const tagesgeld = screen.getByRole('listitem', { name: 'Tagesgeld' });
    const zweit = screen.getByRole('listitem', { name: 'Zweitkonto' });
    await user.click(within(tagesgeld).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(tagesgeld).getByRole('button', { name: 'Bankkonto lösen' })).toBeTruthy();
    expect(within(tagesgeld).getByRole('button', { name: /^Zusammenlegen mit/ })).toBeTruthy();
    expect(within(zweit).getByRole('button', { name: 'Archivieren' })).toBeTruthy();
    expect(within(zweit).getByRole('button', { name: 'Löschen' })).toBeTruthy();

    await user.click(within(tagesgeld).getByRole('button', { name: 'Archivieren' }));
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(11, { archived: true }));
  });

  test('adding a second bank account turns a pair into a group, detaching turns it back', async () => {
    const user = userEvent.setup();
    let banks = structuredClone(BANKS);
    const balances = fakeBalances({
      bankAccounts: vi.fn(async () => structuredClone(banks)),
      createBankAccount: vi.fn(async (input: BankAccountInput) => {
        const created: BankAccount = { id: 13, sortOrder: 5, archived: false, iban: null, institution: null, kind: 'giro', accountId: null, rateMilli: null, ...input };
        banks = [...banks, created];
        return created;
      }),
      updateBankAccount: vi.fn(async (id: number, patch: Partial<BankAccount>) => {
        banks = banks.map((bank) => (bank.id === id ? { ...bank, ...patch } : bank));
        return banks.find((bank) => bank.id === id) as BankAccount;
      }),
    });
    renderDialog(fakeLedger(), balances);

    const giro = await screen.findByRole('listitem', { name: 'Giro' });
    expect(within(giro).getByText('Bank A · DE01')).toBeTruthy();
    await user.click(within(giro).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(giro).getByRole('button', { name: 'Bankkonto hinzufügen' }));
    const form = within(giro).getByRole('form', { name: 'Bankkonto hinzufügen' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Zweit');
    await user.click(within(form).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(balances.createBankAccount).toHaveBeenCalledTimes(1));
    expect(balances.createBankAccount).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Zweit', accountId: 1 }));

    // Jetzt eine Gruppe: das Paar zeigt die Anzahl, das neue Bankkonto steht darunter.
    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'Giro' })).getByText('2 Bankkonten')).toBeTruthy());
    const zweit = await screen.findByRole('listitem', { name: 'Zweit' });
    await user.click(within(zweit).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(zweit).getByRole('button', { name: 'Bankkonto lösen' }));
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(13, { accountId: null }));

    // Zurück zum Paar; das gelöste Bankkonto steht ohne Zuordnung.
    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'Giro' })).getByText('Bank A · DE01')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'Ohne Zuordnung' })).toBeTruthy();
  });

  test('an unassigned bank account goes to an existing or a new account', async () => {
    const user = userEvent.setup();
    const ledger = fakeLedger();
    const balances = fakeBalances();
    renderDialog(ledger, balances);
    const loose = await screen.findByRole('listitem', { name: 'Ungebunden' });

    await user.click(within(loose).getByRole('button', { name: /^Buchungskonto/ }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(9, { accountId: 1 }));

    await user.click(within(screen.getByRole('listitem', { name: 'Ungebunden' })).getByRole('button', { name: /^Buchungskonto/ }));
    await user.click(screen.getByRole('option', { name: 'Neues Konto' }));
    await waitFor(() => expect(ledger.createAccount).toHaveBeenCalledWith({ name: 'Ungebunden', bankAccountId: 9 }));
  });

  test('moving an account sends the full order and plain accounts have no arrows', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    const group = await screen.findByRole('listitem', { name: 'Haushalt' });
    expect(within(screen.getByRole('listitem', { name: 'Bargeld' })).queryByRole('button', { name: 'Nach oben' })).toBeNull();

    // Gruppe nach oben: Gruppe (11, 12) vor das Paar (10), danach das Bankkonto ohne Zuordnung (9).
    await user.click(within(group).getByRole('button', { name: 'Nach oben' }));
    await waitFor(() => expect(balances.orderBankAccounts).toHaveBeenCalledWith([11, 12, 10, 9]));
  });

  test('moving inside a group stays inside the group', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    await screen.findByRole('listitem', { name: 'Haushalt' });
    await user.click(within(screen.getByRole('listitem', { name: 'Zweitkonto' })).getByRole('button', { name: 'Nach oben' }));
    await waitFor(() => expect(balances.orderBankAccounts).toHaveBeenCalledWith([10, 12, 11, 9]));
  });

  test('merge offers the bank account of a pair under its account name and shows differing months', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    const tagesgeld = await screen.findByRole('listitem', { name: 'Tagesgeld' });
    await user.click(within(tagesgeld).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(tagesgeld).getByRole('button', { name: /^Zusammenlegen mit/ }));
    expect(screen.getByRole('option', { name: 'Giro' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Zweitkonto · Haushalt' })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: 'Giro' }));

    const dialog = await screen.findByRole('dialog', { name: 'Bankkonten zusammenlegen' });
    expect(await within(dialog).findByText(/2026-01/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Zusammenlegen' }));
    await waitFor(() => expect(balances.mergeBankAccount).toHaveBeenCalledWith(11, 10));
  });

  test('two bank accounts with IBAN cannot be merged', async () => {
    const user = userEvent.setup();
    renderDialog(fakeLedger(), fakeBalances());
    const zweit = await screen.findByRole('listitem', { name: 'Zweitkonto' });
    await user.click(within(zweit).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(zweit).getByRole('button', { name: /^Zusammenlegen mit/ }));
    expect(screen.queryByRole('option', { name: 'Giro' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Tagesgeld · Haushalt' })).toBeTruthy();
  });

  test('missing details show a hint until edited', async () => {
    globalThis.localStorage?.clear();
    const user = userEvent.setup();
    renderDialog(fakeLedger(), fakeBalances());
    const tagesgeld = await screen.findByRole('listitem', { name: 'Tagesgeld' });
    expect(within(tagesgeld).getByText('IBAN und Institut ergänzen')).toBeTruthy();
    expect(within(screen.getByRole('listitem', { name: 'Zweitkonto' })).queryByText('IBAN und Institut ergänzen')).toBeNull();
    await user.click(within(tagesgeld).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(tagesgeld).queryByText('IBAN und Institut ergänzen')).toBeNull();
  });

  test('an account merges into another account inline', async () => {
    const user = userEvent.setup();
    const ledger = fakeLedger();
    renderDialog(ledger, fakeBalances());
    const group = await screen.findByRole('listitem', { name: 'Haushalt' });
    await user.click(within(group).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(group).getByRole('button', { name: /^Zusammenführen mit/ }));
    await user.click(screen.getByRole('option', { name: 'Bargeld' }));
    await user.click(within(group).getByRole('button', { name: 'Zusammenführen' }));
    await waitFor(() => expect(ledger.mergeAccount).toHaveBeenCalledWith(2, 3));
  });
});

describe('AccountsDialog interest rate', () => {
  const RATE = 'Zinssatz in % pro Jahr';

  /** Die Bankkonten mit einem Zinssatz am Tagesgeld (Id 11). */
  const withRate = (rateMilli: number | null, kind?: BankAccount['kind']) => BANKS.map((bank) => ({
    ...bank,
    rateMilli: bank.id === 11 ? rateMilli : bank.rateMilli,
    ...(bank.id === 10 && kind ? { kind } : {}),
  }));

  test('the rate field shows only for savings accounts, in a group and in a pair', async () => {
    const user = userEvent.setup();
    renderDialog(fakeLedger(), fakeBalances());
    const savings = await screen.findByRole('listitem', { name: 'Tagesgeld' });
    await user.click(within(savings).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(savings).getByRole('textbox', { name: RATE })).toBeTruthy();
    const giro = screen.getByRole('listitem', { name: 'Zweitkonto' });
    await user.click(within(giro).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(giro).queryByRole('textbox', { name: RATE })).toBeNull();
    const pair = screen.getByRole('listitem', { name: 'Giro' });
    await user.click(within(pair).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(pair).queryByRole('textbox', { name: RATE })).toBeNull();
  });

  test('a savings pair shows the rate field too', async () => {
    const user = userEvent.setup();
    renderDialog(fakeLedger(), fakeBalances({ bankAccounts: vi.fn(async () => withRate(null, 'savings')) }));
    const pair = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(pair).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(pair).getByRole('textbox', { name: RATE })).toBeTruthy();
  });

  test('entering a rate saves it as thousandths of a percent', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    const savings = await screen.findByRole('listitem', { name: 'Tagesgeld' });
    await user.click(within(savings).getByRole('button', { name: 'Bearbeiten' }));
    await user.type(within(savings).getByRole('textbox', { name: RATE }), '1,8{Enter}');
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(11, { rateMilli: 1800 }));
  });

  test('clearing the rate sends null', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances({ bankAccounts: vi.fn(async () => withRate(2750)) });
    renderDialog(fakeLedger(), balances);
    const savings = await screen.findByRole('listitem', { name: 'Tagesgeld' });
    await user.click(within(savings).getByRole('button', { name: 'Bearbeiten' }));
    const rate = within(savings).getByRole('textbox', { name: RATE });
    expect((rate as HTMLInputElement).value).toBe('2,75');
    await user.clear(rate);
    await user.type(rate, '{Enter}');
    await waitFor(() => expect(balances.updateBankAccount).toHaveBeenCalledWith(11, { rateMilli: null }));
  });

  test('an invalid rate sends nothing, shows the error and restores the saved value', async () => {
    const user = userEvent.setup();
    const balances = fakeBalances();
    renderDialog(fakeLedger(), balances);
    const savings = await screen.findByRole('listitem', { name: 'Tagesgeld' });
    await user.click(within(savings).getByRole('button', { name: 'Bearbeiten' }));
    const rate = within(savings).getByRole('textbox', { name: RATE });
    await user.type(rate, 'abc{Enter}');
    expect((await screen.findByRole('alert')).textContent).toContain('Der Zinssatz muss zwischen 0 und 100 liegen');
    expect(balances.updateBankAccount).not.toHaveBeenCalled();
    expect((rate as HTMLInputElement).value).toBe('');
  });
});
