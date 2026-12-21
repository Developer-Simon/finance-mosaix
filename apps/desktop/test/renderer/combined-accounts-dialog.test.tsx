import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Account, BankAccount } from '@mosaix/core';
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
  { id: 10, name: 'Girokonto', iban: 'DE01', institution: 'Bank A', kind: 'giro', accountId: 1, sortOrder: 1, archived: false },
  { id: 11, name: 'Tagesgeld', iban: null, institution: null, kind: 'savings', accountId: 2, sortOrder: 2, archived: false },
  { id: 12, name: 'Zweitkonto', iban: 'DE02', institution: 'Bank B', kind: 'giro', accountId: 2, sortOrder: 3, archived: false },
];

function fakeLedger(overrides: Partial<Record<keyof LedgerApi, unknown>> = {}) {
  const api = {
    accounts: vi.fn(async () => structuredClone(ACCOUNTS)),
    createAccount: vi.fn(async (input: { name: string }) => ({ id: 9, name: input.name, archived: false })),
    updateAccount: vi.fn(async (id: number) => ({ id, name: 'x', archived: false })),
    deleteAccount: vi.fn(async () => undefined),
    ...overrides,
  };
  return api as typeof api & LedgerApi;
}

function fakeBalances(overrides: Partial<Record<keyof BalancesApi, unknown>> = {}) {
  const api = {
    bankAccounts: vi.fn(async () => structuredClone(BANKS)),
    updateBankAccount: vi.fn(async (id: number) => ({ ...BANKS.find((bank) => bank.id === id) })),
    createBankAccount: vi.fn(async (input: { name: string }) => ({ id: 13, ...input })),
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
