import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { AssistantContext, type AssistantLink } from '../../src/renderer/src/assistant/AssistantContext';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

// Eine Probe im Ergebnis der Übersicht: zeigt, was der Kontext den Bildschirmen anbietet.
let link: AssistantLink | null = null;
vi.mock('../../src/renderer/src/reports/OverviewScreen', () => ({
  OverviewScreen: () => {
    link = useContext(AssistantContext);
    return null;
  },
}));

const pending = () => new Promise<never>(() => {});

function fakeApi() {
  const client = {
    view: vi.fn(pending),
    send: vi.fn(pending),
    setEnabled: vi.fn(pending),
    setScope: vi.fn(pending),
    sample: vi.fn(pending),
    cancel: vi.fn(pending),
    discard: vi.fn(pending),
  };
  const api = {
    ledger: () => ({ categories: async () => [] }),
    reports: () => ({ overview: pending, flow: pending }),
    assistant: vi.fn(() => client),
  };
  return { api, client };
}

function shell(api: unknown, bookId = 'privat') {
  return (
    <AppShell bookName="Privat" bookId={bookId} bookEncrypted={false} api={api as Api} bookSwitcher={null} />
  );
}

const toggle = () => screen.getByRole('button', { name: 'Assistent' });
const input = () => screen.getByRole('textbox', { name: 'Nachricht an den Assistenten' }) as HTMLTextAreaElement;

beforeEach(() => {
  link = null;
  localStorage.clear();
});

test('ohne Öffnen wird die Assistenten-API nie gerufen', () => {
  const { api } = fakeApi();
  render(shell(api));
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(api.assistant).not.toHaveBeenCalled();
});

test('Öffnen per Klick ruft die API, Schließen gibt den Fokus an den Knopf zurück', async () => {
  const { api } = fakeApi();
  const { container } = render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(api.assistant).toHaveBeenCalledWith('privat'));
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  expect(container.querySelector('.window')!.classList.contains('assistant-open')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Assistent schließen' }), { detail: 1 });
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(toggle());
});

test('ein geschriebener Text bleibt beim Schließen und erneuten Öffnen erhalten', () => {
  const { api } = fakeApi();
  render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  fireEvent.change(input(), { target: { value: 'Hallo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Assistent schließen' }), { detail: 1 });
  fireEvent.click(toggle(), { detail: 1 });
  expect(input().value).toBe('Hallo');
});

test('ask füllt ein leeres Feld vor und sendet nie', async () => {
  const { api, client } = fakeApi();
  render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(link).not.toBeNull());
  link!.ask!(5, false);
  await waitFor(() => expect(input().value).toBe('Schlage für die 5 Umsätze ohne Kategorie passende Kategorien und kurze Buchungstexte vor.'));
  expect(client.send).not.toHaveBeenCalled();
});

test('ask mit einem Umsatz nimmt den Einzelsatz', async () => {
  const { api } = fakeApi();
  render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(link).not.toBeNull());
  link!.ask!(1, true);
  await waitFor(() => expect(input().value).toBe('Schlage für den Umsatz ohne Kategorie passende Kategorien und kurze Buchungstexte vor.'));
});

test('ask überschreibt einen eigenen Text nicht', async () => {
  const { api } = fakeApi();
  render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  fireEvent.change(input(), { target: { value: 'Eigener Text' } });
  await waitFor(() => expect(link).not.toBeNull());
  link!.ask!(5, false);
  expect(input().value).toBe('Eigener Text');
});

test('ein Buchwechsel leert Text und Verlauf', async () => {
  const { api } = fakeApi();
  const { rerender } = render(shell(api, 'privat'));
  fireEvent.click(toggle(), { detail: 1 });
  fireEvent.change(input(), { target: { value: 'Hallo' } });
  rerender(shell(api, 'andere'));
  await waitFor(() => expect(input().value).toBe(''));
});

test('die Vorschläge der Ansicht und die Vorgaben stehen im Kontext', async () => {
  const { api, client } = fakeApi();
  const scope = { fields: {}, examples: false, examplesMonths: 12, rows: 'all', replaceRules: true };
  client.view.mockResolvedValueOnce({
    revision: 1, busy: false, entries: [], discardable: [], scope, consent: { message: true, rows: true },
    status: { available: true, enabled: false, connection: { state: 'disconnected', name: null } },
    suggestions: [{ key: 'a', categoryId: 5 }, { key: 'b', text: 'Brot' }],
  } as never);
  render(shell(api));
  await waitFor(() => expect(link).not.toBeNull());
  expect(link!.rows).toBe('uncategorised');
  expect(link!.replaceRules).toBe(false);
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(link!.rows).toBe('all'));
  expect(link!.replaceRules).toBe(true);
  expect([...link!.suggestions]).toEqual([['a', { categoryId: 5 }], ['b', { text: 'Brot' }]]);
});

test.each([
  [5, 'Schlage für die 5 Umsätze passende Kategorien und kurze Buchungstexte vor.'],
  [1, 'Schlage für den Umsatz passende Kategorien und kurze Buchungstexte vor.'],
])('ask im Modus „Alle“ nennt keine fehlende Kategorie (%i)', async (count, text) => {
  const { api, client } = fakeApi();
  client.view.mockResolvedValueOnce({
    revision: 1, busy: false, entries: [], discardable: [], suggestions: [], consent: { message: true, rows: true, balances: false },
    balance: { obscure: false, active: null, namesSent: false },
    scope: { fields: {}, examples: false, examplesMonths: 12, rows: 'all', replaceRules: false },
    status: { available: true, enabled: true, connection: { state: 'ready', name: 'Claude Code' }, cacheExpiresAt: null },
  } as never);
  render(shell(api));
  await waitFor(() => expect(link).not.toBeNull());
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(link!.rows).toBe('all'));
  link!.ask!(count, false);
  await waitFor(() => expect(input().value).toBe(text));
});

const button = () => screen.getByRole('switch', { name: 'Knopf in der Titelleiste' });

test('Ausblenden schaltet den Assistenten aus, die Wahl bleibt gespeichert', async () => {
  const { api, client } = fakeApi();
  client.setEnabled.mockResolvedValue({ enabled: false } as never);
  const first = render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'Einstellungen' }));
  fireEvent.click(button());
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Assistent' })).toBeNull());
  expect(client.setEnabled).toHaveBeenCalledWith(false);
  expect(screen.queryByRole('switch', { name: 'Assistent' })).toBeNull();
  expect(first.container.querySelector('aside.assistant')).toBeNull();
  expect(first.container.querySelector('.window')!.classList.contains('assistant-open')).toBe(false);
  first.unmount();

  render(shell(api));
  expect(screen.queryByRole('button', { name: 'Assistent' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Einstellungen' }));
  fireEvent.click(button());
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  // Einblenden schaltet nicht von selbst wieder ein.
  expect(client.setEnabled).toHaveBeenCalledTimes(1);
});

test('scheitert das Ausschalten, bleibt der Knopf sichtbar', async () => {
  const { api, client } = fakeApi();
  client.setEnabled.mockRejectedValue(new Error('nein'));
  render(shell(api));
  fireEvent.click(screen.getByRole('button', { name: 'Einstellungen' }));
  fireEvent.click(button());
  await waitFor(() => expect(client.setEnabled).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
  expect(toggle()).toBeTruthy();
});
