import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { AccountsDialog } from '../../src/renderer/src/ledger/AccountsDialog';

function fakeApi(list = [
  { id: 1, name: 'Haushalt', archived: false },
  { id: 2, name: 'Giro', archived: false },
  { id: 3, name: 'Altes Konto', archived: true },
]) {
  return {
    accounts: vi.fn(async () => structuredClone(list)),
    createAccount: vi.fn(async (name: string) => ({ id: 9, name, archived: false })),
    updateAccount: vi.fn(async (id: number) => ({ id, name: 'x', archived: false })),
    deleteAccount: vi.fn(async () => {}),
    mergeAccount: vi.fn(async () => {}),
  } as unknown as LedgerApi & Record<string, ReturnType<typeof vi.fn>>;
}

describe('AccountsDialog', () => {
  test('Konto zusammenführen ruft mergeAccount mit beiden IDs, lädt neu und meldet die Änderung', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const onChanged = vi.fn();
    render(<AccountsDialog api={api} onClose={() => {}} onChanged={onChanged} />);
    const row = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
    await user.click(within(row).getByRole('button', { name: /^Zusammenführen mit:/ }));
    await user.click(screen.getByRole('option', { name: 'Haushalt' }));
    await user.click(within(row).getByRole('button', { name: 'Zusammenführen' }));
    await waitFor(() => expect(api.mergeAccount).toHaveBeenCalledWith(2, 1));
    expect(api.accounts).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalled();
  });

  test('Umbenennen speichert beim Verlassen des Feldes', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<AccountsDialog api={api} onClose={() => {}} onChanged={() => {}} />);
    const row = await screen.findByRole('listitem', { name: 'Giro' });
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));
    const input = within(row).getByRole('textbox', { name: 'Name' });
    await user.clear(input);
    await user.type(input, 'Girokonto{Enter}');
    await waitFor(() => expect(api.updateAccount).toHaveBeenCalledWith(2, { name: 'Girokonto' }));
  });

  test('ein archiviertes Konto lässt sich löschen, ein aktives nicht', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<AccountsDialog api={api} onClose={() => {}} onChanged={() => {}} />);
    const alt = await screen.findByRole('listitem', { name: 'Altes Konto' });
    const aktiv = screen.getByRole('listitem', { name: 'Haushalt' });
    expect(within(aktiv).queryByRole('button', { name: 'Löschen' })).toBeNull();
    await user.click(within(alt).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(api.deleteAccount).toHaveBeenCalledWith(3));
  });

  test('archivieren und wiederherstellen', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<AccountsDialog api={api} onClose={() => {}} onChanged={() => {}} />);
    await user.click(within(await screen.findByRole('listitem', { name: 'Haushalt' })).getByRole('button', { name: 'Archivieren' }));
    await waitFor(() => expect(api.updateAccount).toHaveBeenCalledWith(1, { archived: true }));
    await user.click(within(screen.getByRole('listitem', { name: 'Altes Konto' })).getByRole('button', { name: 'Wiederherstellen' }));
    await waitFor(() => expect(api.updateAccount).toHaveBeenCalledWith(3, { archived: false }));
  });

  test('Konto anlegen über das Formular', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<AccountsDialog api={api} onClose={() => {}} onChanged={() => {}} />);
    const form = await screen.findByRole('form', { name: 'Neues Konto' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Sparen');
    await user.click(within(form).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(api.createAccount).toHaveBeenCalledWith({ name: 'Sparen' }));
  });
});
