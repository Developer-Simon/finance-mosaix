import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Account, BalanceGroup, BankAccount, CategoryNode, SplitProposal } from '@mosaix/core';
import { describe, expect, test, vi } from 'vitest';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { BankAccountsDialog } from '../../src/renderer/src/balances/BankAccountsDialog';
import { CorrectionDialog } from '../../src/renderer/src/balances/CorrectionDialog';
import { SplitDialog } from '../../src/renderer/src/balances/SplitDialog';

const LEDGER_ACCOUNTS: Account[] = [
  { id: 1, name: 'Giro', archived: false },
  { id: 2, name: 'Tagesgeld', archived: false },
];

const CATEGORIES = [{
  id: 5, parentId: null, name: 'Sonstiges', kind: 'expense', sortOrder: 1,
  children: [{ id: 6, parentId: 5, name: 'Korrektur', kind: 'transfer', sortOrder: 1 }],
}] as unknown as CategoryNode[];

function fakeApi(overrides: Partial<Record<keyof BalancesApi, unknown>> = {}) {
  const api = {
    split: vi.fn(async () => ({ month: '2026-06', amounts: [], remainderAccountId: null })),
    applySplit: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    correct: vi.fn(async () => ({ canUndo: true, canRedo: false })),
    bankAccounts: vi.fn(async () => []),
    createBankAccount: vi.fn(async (input: { name: string }) => ({ id: 9, name: input.name })),
    updateBankAccount: vi.fn(async () => ({})),
    deleteBankAccount: vi.fn(async () => undefined),
    ...overrides,
  };
  return api as typeof api & BalancesApi;
}

function fakeLedger(): LedgerApi {
  return {
    accounts: vi.fn(async () => LEDGER_ACCOUNTS),
    categories: vi.fn(async () => CATEGORIES),
  } as unknown as LedgerApi;
}

/** Gruppe „Giro“: Bank 1.734,56 € gegen Buchungen 1.700,00 € = 34,56 € Differenz. */
function group(overrides: Partial<BalanceGroup> = {}): BalanceGroup {
  return {
    accountId: 1, name: 'Giro', rows: [], recorded: 2, expected: 2,
    bankCents: 173456, bookedCents: 170000, diffCents: 3456, correction: null,
    ...overrides,
  };
}

describe('Kontostände-Dialoge', () => {
  test('split dialog shows the amounts and names the account with the rest', async () => {
    const user = userEvent.setup();
    const proposal: SplitProposal = {
      month: '2026-06',
      amounts: [
        { accountId: 1, name: 'Giro', cents: 120000 },
        { accountId: 2, name: 'Tagesgeld', cents: 50000 },
      ],
      remainderAccountId: 2,
    };
    const api = fakeApi({ split: vi.fn(async () => proposal) });
    const onChanged = vi.fn();
    const onClose = vi.fn();
    render(<SplitDialog api={api} month="2026-06" onClose={onClose} onChanged={onChanged} />);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1.200,00 €')).toBeTruthy();
    expect(within(dialog).getByText('500,00 €')).toBeTruthy();
    expect(within(dialog).getByText('Das Konto „Tagesgeld“ erhält den Rest des Anfangskapitals.')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Aufteilen' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(api.applySplit).toHaveBeenCalledWith('2026-06');
    expect(onClose).toHaveBeenCalled();
  });

  test('correction dialog creates, adjusts and announces the deletion', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const ledger = fakeLedger();
    const onChanged = vi.fn();
    const onClose = vi.fn();

    // Neu: feste Zeile, Vorgabe-Text, neutrale Kategorie ohne Vorgabe.
    const first = render(
      <CorrectionDialog api={api} ledger={ledger} month="2026-06" group={group()} correctionCategoryId={null}
        onClose={onClose} onChanged={onChanged} />,
    );
    let dialog = await screen.findByRole('dialog', { name: 'Abgleichen' });
    expect(within(dialog).getByText('Giro')).toBeTruthy();
    expect(within(dialog).getByText('30.06.2026')).toBeTruthy();
    expect(within(dialog).getByText('34,56 €')).toBeTruthy();
    expect(within(dialog).getByRole('textbox', { name: 'Text' })).toHaveProperty('value', 'Korrektur Kontostand');
    expect(within(dialog).getByRole('button', { name: 'Kategorie: Korrektur (neu, neutral)' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Korrigieren' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(api.correct).toHaveBeenLastCalledWith('2026-06', { accountId: 1, text: 'Korrektur Kontostand', categoryId: null });
    first.unmount();

    // Offen: Titel, Text und Kategorie aus der Korrektur, neuer Betrag = Korrektur + Differenz.
    const open = group({
      diffCents: -1000,
      correction: { transactionId: 7, cents: -2000, text: 'Mietkorrektur', categoryId: 6 },
    });
    const second = render(
      <CorrectionDialog api={api} ledger={ledger} month="2026-06" group={open} correctionCategoryId={null}
        onClose={onClose} onChanged={onChanged} />,
    );
    dialog = await screen.findByRole('dialog', { name: 'Korrektur anpassen' });
    expect(within(dialog).getByText('-30,00 €')).toBeTruthy();
    expect(within(dialog).getByRole('textbox', { name: 'Text' })).toHaveProperty('value', 'Mietkorrektur');
    expect(within(dialog).getByRole('button', { name: 'Kategorie: Korrektur' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(api.correct).toHaveBeenLastCalledWith('2026-06', { accountId: 1, text: 'Mietkorrektur', categoryId: 6 });
    second.unmount();

    // Der neue Betrag ist 0: der Dialog sagt, dass die Korrektur gelöscht wird.
    render(
      <CorrectionDialog api={api} ledger={ledger} month="2026-06"
        group={group({ diffCents: 2000, correction: { transactionId: 7, cents: -2000, text: 'Mietkorrektur', categoryId: 6 } })}
        correctionCategoryId={null} onClose={onClose} onChanged={onChanged} />,
    );
    dialog = await screen.findByRole('dialog', { name: 'Korrektur anpassen' });
    expect(within(dialog).getByText('Die Korrektur wird gelöscht.')).toBeTruthy();
  });

  test('bank accounts can be created, reordered, archived and assigned', async () => {
    const user = userEvent.setup();
    const list: BankAccount[] = [
      { id: 1, name: 'Girokonto', iban: null, institution: null, kind: 'giro', accountId: 1, sortOrder: 1, archived: false },
      { id: 2, name: 'Tagesgeld', iban: null, institution: null, kind: 'savings', accountId: null, sortOrder: 2, archived: false },
    ];
    const api = fakeApi({ bankAccounts: vi.fn(async () => list) });
    const onChanged = vi.fn();
    render(<BankAccountsDialog api={api} ledger={fakeLedger()} onClose={() => {}} onChanged={onChanged} />);

    const dialog = await screen.findByRole('dialog', { name: 'Bankkonten' });
    await screen.findByRole('listitem', { name: 'Tagesgeld' });

    // Anlegen über das Formular am Ende.
    const form = within(dialog).getByRole('form', { name: 'Neues Bankkonto' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Sparkonto');
    await user.click(within(form).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(api.createBankAccount).toHaveBeenCalledWith({
      name: 'Sparkonto', iban: null, institution: null, kind: 'giro', accountId: null,
    }));

    // Reihenfolge: Tagesgeld nach oben tauscht die sortOrder mit Girokonto.
    const tagesgeld = within(dialog).getByRole('listitem', { name: 'Tagesgeld' });
    await user.click(within(tagesgeld).getByRole('button', { name: 'Nach oben' }));
    await waitFor(() => expect(api.updateBankAccount).toHaveBeenCalledWith(2, { sortOrder: 1 }));
    expect(api.updateBankAccount).toHaveBeenCalledWith(1, { sortOrder: 2 });

    // Archivieren.
    const girokonto = within(dialog).getByRole('listitem', { name: 'Girokonto' });
    await user.click(within(girokonto).getByRole('button', { name: 'Archivieren' }));
    await waitFor(() => expect(api.updateBankAccount).toHaveBeenCalledWith(1, { archived: true }));

    // Buchungskonto zuordnen.
    await user.click(within(tagesgeld).getByRole('button', { name: 'Buchungskonto: Kein Buchungskonto' }));
    await user.click(screen.getByRole('option', { name: 'Giro' }));
    await waitFor(() => expect(api.updateBankAccount).toHaveBeenCalledWith(2, { accountId: 1 }));
    expect(onChanged).toHaveBeenCalled();
  });

  test('a bank account without IBAN or institution shows a hint until it is edited', async () => {
    globalThis.localStorage?.clear();
    const user = userEvent.setup();
    const list: BankAccount[] = [
      { id: 1, name: 'Comdirect', iban: null, institution: null, kind: 'giro', accountId: null, sortOrder: 1, archived: false },
      { id: 2, name: 'Voll', iban: 'DE89370400440532013000', institution: 'Bank', kind: 'giro', accountId: null, sortOrder: 2, archived: false },
    ];
    const api = fakeApi({ bankAccounts: vi.fn(async () => list) });
    render(<BankAccountsDialog bookId="b1" api={api} ledger={fakeLedger()} onClose={() => {}} onChanged={() => {}} />);
    const comdirect = await screen.findByRole('listitem', { name: 'Comdirect' });
    expect(within(comdirect).getByText('IBAN und Institut ergänzen')).toBeTruthy();
    expect(within(screen.getByRole('listitem', { name: 'Voll' })).queryByText('IBAN und Institut ergänzen')).toBeNull();
    await user.click(within(comdirect).getByRole('button', { name: 'Bearbeiten' }));
    expect(within(comdirect).queryByText('IBAN und Institut ergänzen')).toBeNull();
  });
});

describe('Bankkonten zusammenlegen', () => {
  const ACCOUNT = (over: Partial<BankAccount>): BankAccount => ({
    id: 1, name: 'Giro', iban: null, institution: null, kind: 'giro', accountId: null, sortOrder: 1, archived: false,
    ...over,
  });

  test('merge shows differing months and reloads the list', async () => {
    const user = userEvent.setup();
    const accounts = [ACCOUNT({ id: 1, name: 'Giro' }), ACCOUNT({ id: 2, name: 'Tagesgeld', sortOrder: 2 })];
    const api = fakeApi({
      bankAccounts: vi.fn(async () => accounts),
      mergePreview: vi.fn(async () => ({ differing: [{ month: '2026-05', sourceCents: 100000, targetCents: 90000 }] })),
      mergeBankAccount: vi.fn(async () => accounts[1]),
    });
    render(<BankAccountsDialog api={api} ledger={fakeLedger()} onClose={vi.fn()} onChanged={vi.fn()} />);

    const giro = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(giro).getByRole('button', { name: /Zusammenlegen mit/ }));
    await user.click(screen.getByRole('option', { name: 'Tagesgeld' }));

    expect(await screen.findByText(/2026-05/)).toBeTruthy();
    expect(screen.getByText('Danach lassen sich frühere Schritte nicht mehr rückgängig machen.')).toBeTruthy();
    expect(api.mergePreview).toHaveBeenCalledWith(1, 2);

    await user.click(screen.getByRole('button', { name: 'Zusammenlegen' }));
    expect(api.mergeBankAccount).toHaveBeenCalledWith(1, 2);
    await waitFor(() => expect(api.bankAccounts).toHaveBeenCalledTimes(2));
  });

  test('merge is not offered between two accounts with IBAN', async () => {
    const accounts = [
      ACCOUNT({ id: 1, name: 'Giro', iban: 'DE01' }),
      ACCOUNT({ id: 2, name: 'Tagesgeld', iban: 'DE02', sortOrder: 2 }),
    ];
    const api = fakeApi({ bankAccounts: vi.fn(async () => accounts) });
    render(<BankAccountsDialog api={api} ledger={fakeLedger()} onClose={vi.fn()} onChanged={vi.fn()} />);

    const giro = await screen.findByRole('listitem', { name: 'Giro' });
    expect(within(giro).queryByRole('button', { name: /Zusammenlegen mit/ })).toBeNull();
  });
});
