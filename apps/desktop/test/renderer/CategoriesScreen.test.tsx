import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { ApiError } from '../../src/renderer/src/api/client';
import { CategoriesScreen } from '../../src/renderer/src/categories/CategoriesScreen';
import { accounts, cats, GEHALT } from './fixtures';

afterEach(() => vi.unstubAllGlobals());

const ABOS = cats[3]!.children[2]!.id;
const HOBBY = cats[3]!.children[0]!.id;
const BARGELD = cats[0]!.children[2]!.id;

function fakeApi(over: Partial<LedgerApi> = {}): LedgerApi {
  return {
    accounts: vi.fn(async () => structuredClone(accounts)),
    createAccount: vi.fn(async (name: string) => ({ id: 3, name, archived: false })),
    updateAccount: vi.fn(async (id: number) => ({ id, name: 'Haushalt', archived: false })),
    deleteAccount: vi.fn(async () => {}),
    mergeAccount: vi.fn(async () => {}),
    categories: vi.fn(async () => structuredClone(cats)),
    createCategory: vi.fn(async (input) => ({
      id: 99, parentId: input.parentId, name: input.name, kind: input.kind ?? 'expense', sortOrder: 0,
    })),
    updateCategory: vi.fn(async (id: number, patch) => ({
      id, parentId: null, name: 'x', kind: 'expense' as const, sortOrder: 0, ...patch,
    })),
    mergeCategory: vi.fn(async () => {}),
    deleteCategory: vi.fn(async () => {}),
    transactions: vi.fn(async () => []),
    batch: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    history: vi.fn(),
    ...over,
  } as unknown as LedgerApi;
}

/** Zeile (li) eines Kategorienamens im Baum. */
async function rowOf(name: string): Promise<HTMLElement> {
  const name$ = await screen.findByText(name, { selector: '.cat-name' });
  return name$.closest('li') as HTMLElement;
}

describe('CategoriesScreen', () => {
  test('zeigt Einnahmen mit drei Unterkategorien', async () => {
    render(<CategoriesScreen api={fakeApi()} />);
    // „Einnahmen“ ist Haupt- und Unterkategorie zugleich; die erste Fundstelle ist der Hauptknoten.
    const [top] = await screen.findAllByText('Einnahmen', { selector: '.cat-name' });
    const item = top!.closest('li') as HTMLElement;
    expect(item.querySelectorAll('.cat-children .cat-name')).toHaveLength(3);
  });

  test('Art über das Auswahlmenü setzen speichert sofort und gibt den Fokus zurück', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<CategoriesScreen api={api} />);
    const row = await rowOf('Gehalt');
    const trigger = within(row).getByRole('button', { name: /^Art: Gehalt/ });
    trigger.focus();
    // Erster Pfeil öffnet das Menü auf der aktuellen Art, zweiter Pfeil springt auf „Sparen/Investment“.
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(api.updateCategory).toHaveBeenCalledWith(GEHALT, { kind: 'saving' });
    expect(document.activeElement).toBe(trigger);
  });

  test('Doppelklick und Enter benennt um', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<CategoriesScreen api={api} />);
    await user.dblClick(await screen.findByText('Abos', { selector: '.cat-name' }));
    await user.keyboard('Streaming{Enter}');
    expect(api.updateCategory).toHaveBeenCalledWith(ABOS, { name: 'Streaming' });
  });

  test('category_in_use beim Löschen zeigt die Meldung', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      deleteCategory: vi.fn(async () => {
        throw new ApiError(409, 'category_in_use', 'in use');
      }),
    });
    render(<CategoriesScreen api={api} />);
    const row = await rowOf('Abos');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Löschen' }));
    expect(await screen.findByText('Wird noch verwendet – stattdessen zusammenlegen')).toBeTruthy();
  });

  test('Zusammenlegen mit einer Unterkategorie ruft mergeCategory und lädt neu', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<CategoriesScreen api={api} />);
    const row = await rowOf('Abos');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Zusammenlegen mit …' }));
    await user.type(screen.getByRole('textbox'), 'Hobby{Enter}');
    expect(api.mergeCategory).toHaveBeenCalledWith(ABOS, HOBBY);
    expect(api.categories).toHaveBeenCalledTimes(2);
  });

  test('switches between categories and rules, the title is not repeated', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      suggestionRules: vi.fn(async () => ({
        rules: [{ id: 1, kind: 'contains' as const, pattern: 'Stadtwerke', text: 'Strom', categoryId: null }],
        learned: [{ key: 'REWE MARKT', text: 'REWE', categoryId: null, mixed: false, count: 2 }],
        disabled: [],
      })),
    });
    render(<CategoriesScreen api={api} />);
    await rowOf('Abos');
    expect(screen.queryByRole('heading', { name: 'Kategorien' })).toBeNull();
    const tree = document.getElementById('cats-panel-tree')!;
    const rules = document.getElementById('cats-panel-rules')!;
    expect(rules.hidden).toBe(true);

    await user.click(await screen.findByRole('button', { name: 'Regeln (2)' }));
    expect(rules.hidden).toBe(false);
    expect(tree.hidden).toBe(true);
    expect(screen.queryByRole('button', { name: 'Hauptkategorie' })).toBeNull();
  });

  test('the rules reload after a merge', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      suggestionRules: vi.fn(async () => ({ rules: [], learned: [], disabled: [] })),
    });
    render(<CategoriesScreen api={api} />);
    const row = await rowOf('Abos');
    // Der Baum kommt erst nach dem ersten Laden; erst danach zählt das Neuladen durch die Zusammenlegung.
    await waitFor(() => expect(api.suggestionRules).toHaveBeenCalled());
    const before = vi.mocked(api.suggestionRules).mock.calls.length;
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Zusammenlegen mit …' }));
    await user.type(screen.getByRole('textbox'), 'Hobby{Enter}');
    await waitFor(() => expect(vi.mocked(api.suggestionRules).mock.calls.length).toBeGreaterThan(before));
  });

  test('Rechtsklick auf eine Hauptkategorie öffnet das Menü mit Unterkategorie hinzufügen', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<CategoriesScreen api={api} />);
    const row = await rowOf('Hobby und Freizeit');
    fireEvent.contextMenu(row.querySelector('.cat-row')!);
    await user.click(screen.getByRole('menuitem', { name: 'Unterkategorie hinzufügen' }));
    await user.type(screen.getByPlaceholderText('Neuer Name'), 'Sport{Enter}');
    expect(api.createCategory).toHaveBeenCalledWith({ name: 'Sport', parentId: cats[3]!.id });
  });

  test('Esc schließt das Menü', async () => {
    const user = userEvent.setup();
    render(<CategoriesScreen api={fakeApi()} />);
    const row = await rowOf('Abos');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  test('Esc lässt das Kategorienmenü erst ausblenden, nachdem es zurückgegangen ist', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const user = userEvent.setup();
    render(<CategoriesScreen api={fakeApi()} />);
    const row = await rowOf('Abos');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    expect(screen.getByRole('menu').className).not.toContain('closing');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('menu').className).toContain('closing');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  test('Unterkategorien lassen sich ein- und ausklappen', async () => {
    const user = userEvent.setup();
    render(<CategoriesScreen api={fakeApi()} />);
    await rowOf('Abos');
    const toggle = screen.getByRole('button', { name: 'Hobby und Freizeit: Einklappen' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hobby und Freizeit: Ausklappen' }).getAttribute('aria-expanded')).toBe('false');
  });

  test('das Art-Icon schaltet die Art der Kategorie weiter', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<CategoriesScreen api={api} />);
    const row = await rowOf('Bargeld');
    await user.click(within(row).getByRole('button', { name: /^Art: Ausgabe/ }));
    expect(api.updateCategory).toHaveBeenCalledWith(BARGELD, { kind: 'saving' });
  });
});

describe('Kategorien: Umbuchungen', () => {
  test('a transfer category can be chosen for own transfers', async () => {
    const user = userEvent.setup();
    const transfer = { id: 77, parentId: null, name: 'Umbuchung', kind: 'transfer' as const, sortOrder: 0, children: [] };
    const api = fakeApi({
      categories: vi.fn(async () => [transfer]),
      transferCategory: vi.fn(async () => ({ categoryId: null })),
      setTransferCategory: vi.fn(async (categoryId: number) => ({ categoryId })),
    });
    render(<CategoriesScreen api={api} />);

    const row = await rowOf('Umbuchung');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(screen.getByRole('menuitem', { name: 'Für eigene Überträge verwenden' }));

    expect(api.setTransferCategory).toHaveBeenCalledWith(77);
    expect(await within(await rowOf('Umbuchung')).findByText('Eigene Überträge')).toBeTruthy();
  });
});
