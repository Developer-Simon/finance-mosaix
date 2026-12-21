import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import { ApiError } from '../../src/renderer/src/api/client';
import { RulesSection } from '../../src/renderer/src/categories/RulesSection';
import { cats } from './fixtures';

const KOSTEN = cats[4]!.children[0]!.id;
const LEBENSMITTEL = cats[4]!.children[2]!.id;

const OVERVIEW = {
  rules: [{ id: 1, kind: 'contains' as const, pattern: 'Stadtwerke', text: null, categoryId: KOSTEN }],
  learned: [
    { key: 'REWE MARKT', text: 'REWE', categoryId: LEBENSMITTEL, mixed: false, count: 12 },
    { key: 'AMAZON PAYMENTS', text: 'Amazon', categoryId: null, mixed: true, count: 9 },
  ],
  disabled: [{ id: 5, key: 'SPARKASSE' }],
};

function fakeApi(over: Partial<LedgerApi> = {}, overview = structuredClone(OVERVIEW)): LedgerApi {
  return {
    suggestionRules: vi.fn(async () => structuredClone(overview)),
    createSuggestionRule: vi.fn(async (input) => ({ id: 9, ...input })),
    updateSuggestionRule: vi.fn(async (id: number, input) => ({ id, ...input })),
    deleteSuggestionRule: vi.fn(async () => {}),
    disableSuggestions: vi.fn(async (key: string) => ({ id: 7, key })),
    ...over,
  } as unknown as LedgerApi;
}

/** Listeneintrag (li) eines Musters oder Schlüssels. */
async function entryOf(key: string): Promise<HTMLElement> {
  return (await screen.findByText(key, { selector: '.rule-key' })).closest('li') as HTMLElement;
}

describe('RulesSection', () => {
  test('lists defined, learned and turned off entries', async () => {
    render(<RulesSection api={fakeApi()} tree={cats} />);
    expect(await screen.findByText('Festgelegt')).toBeTruthy();
    expect(screen.getByText('Gelernt')).toBeTruthy();
    expect(screen.getByText('Abgeschaltet')).toBeTruthy();
    expect(screen.getByText('enthält', { exact: false })).toBeTruthy();
    expect(screen.getByText('Stadtwerke', { selector: '.rule-key' })).toBeTruthy();
    expect((await entryOf('REWE MARKT')).textContent).toContain('REWE');
    expect(screen.getByText('SPARKASSE', { selector: '.rule-key' })).toBeTruthy();
  });

  test('a mixed entry says so and shows its count', async () => {
    render(<RulesSection api={fakeApi()} tree={cats} />);
    const row = await entryOf('AMAZON PAYMENTS');
    expect(within(row).getByText('wechselnd')).toBeTruthy();
    expect(within(row).getByText('9×')).toBeTruthy();
  });

  test('adds a rule, save waits for a word and a text or a category', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<RulesSection api={api} tree={cats} />);
    await user.click(await screen.findByRole('button', { name: 'Regel' }));

    const save = screen.getByRole('button', { name: 'Speichern' });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    await user.type(screen.getByLabelText('Suchwort'), 'Bäcker');
    expect((save as HTMLButtonElement).disabled).toBe(true);

    await user.type(screen.getByLabelText('Text'), 'Bäckerei');
    expect((save as HTMLButtonElement).disabled).toBe(false);

    await user.click(save);
    expect(api.createSuggestionRule).toHaveBeenCalledWith({
      kind: 'contains', pattern: 'Bäcker', text: 'Bäckerei', categoryId: null,
    });
  });

  test('editing a learned entry creates an exact rule', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<RulesSection api={api} tree={cats} />);
    const row = await entryOf('REWE MARKT');
    await user.click(within(row).getByRole('button', { name: 'Bearbeiten' }));

    expect((screen.getByLabelText('Suchwort') as HTMLInputElement).value).toBe('REWE MARKT');
    expect((screen.getByLabelText('Text') as HTMLInputElement).value).toBe('REWE');
    expect(screen.getByRole('button', { name: 'ist' }).getAttribute('aria-pressed')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(api.createSuggestionRule).toHaveBeenCalledWith({
      kind: 'exact', pattern: 'REWE MARKT', text: 'REWE', categoryId: LEBENSMITTEL,
    });
  });

  test('turning off and on again calls the API and reloads', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<RulesSection api={api} tree={cats} />);
    await user.click(within(await entryOf('REWE MARKT')).getByRole('button', { name: 'Nicht mehr vorschlagen' }));
    expect(api.disableSuggestions).toHaveBeenCalledWith('REWE MARKT');
    await waitFor(() => expect(api.suggestionRules).toHaveBeenCalledTimes(2));

    await user.click(within(await entryOf('SPARKASSE')).getByRole('button', { name: 'Wieder vorschlagen' }));
    expect(api.deleteSuggestionRule).toHaveBeenCalledWith(5);
    await waitFor(() => expect(api.suggestionRules).toHaveBeenCalledTimes(3));
  });

  test('a duplicate keeps the form open with the message', async () => {
    const user = userEvent.setup();
    const api = fakeApi({
      createSuggestionRule: vi.fn(async () => {
        throw new ApiError(409, 'duplicate_name', 'A rule with this pattern already exists.');
      }),
    });
    render(<RulesSection api={api} tree={cats} />);
    await user.click(await screen.findByRole('button', { name: 'Regel' }));
    await user.type(screen.getByLabelText('Suchwort'), 'Stadtwerke');
    await user.type(screen.getByLabelText('Text'), 'Strom');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText('Dieser Name ist schon vergeben')).toBeTruthy();
    expect(screen.getByLabelText('Suchwort')).toBeTruthy();
  });

  test('search and show all work on long lists', async () => {
    const user = userEvent.setup();
    const learned = Array.from({ length: 60 }, (_, i) => ({
      key: `FIRMA ${i}`, text: `Text ${i}`, categoryId: LEBENSMITTEL, mixed: false, count: 60 - i,
    }));
    const api = fakeApi({}, { rules: [], learned, disabled: [] });
    render(<RulesSection api={api} tree={cats} />);
    await screen.findByText('FIRMA 0', { selector: '.rule-key' });
    expect(document.querySelectorAll('.rule-row')).toHaveLength(50);

    await user.click(screen.getByRole('button', { name: 'Alle 60 zeigen' }));
    expect(document.querySelectorAll('.rule-row')).toHaveLength(60);

    await user.type(screen.getByRole('searchbox'), 'FIRMA 5');
    expect(document.querySelectorAll('.rule-row')).toHaveLength(11);
    expect(screen.queryByRole('button', { name: /Alle \d+ zeigen/ })).toBeNull();
  });

  test('the empty state explains where rules come from', async () => {
    const api = fakeApi({}, { rules: [], learned: [], disabled: [] });
    render(<RulesSection api={api} tree={cats} />);
    expect(await screen.findByText('Noch keine Regeln. Sie entstehen beim Import von Kontoauszügen.')).toBeTruthy();
  });
});
