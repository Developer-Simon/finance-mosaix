import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Api } from '../../src/renderer/src/api/client';
import { AssistantContext, type AssistantLink } from '../../src/renderer/src/assistant/AssistantContext';
import { AppShell } from '../../src/renderer/src/shell/AppShell';
import type { BalanceFix } from '@mosaix/core/assistant';

// Die Buchungsseite erhält den Sprung; hier nur festgehalten.
let ledgerProps: { month: string; jump?: unknown } | null = null;
vi.mock('../../src/renderer/src/ledger/LedgerScreen', () => ({
  LedgerScreen: (props: { month: string; jump?: unknown }) => {
    ledgerProps = props;
    return null;
  },
}));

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
    view: vi.fn((_after: number | null) => pending()),
    send: vi.fn(pending),
    setEnabled: vi.fn(pending),
    setScope: vi.fn(pending),
    sample: vi.fn(pending),
    cancel: vi.fn(pending),
    discard: vi.fn(pending),
    previewBalance: vi.fn(pending),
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
  ledgerProps = null;
  localStorage.clear();
});

const BALANCE_PROMPT = 'Warum weicht der Kontostand im Juni 2026 ab?';
const REMOVE = { name: 'Kontostand entfernen' };

/** Ansicht mit Verbindung; entries sind die Karten im Verlauf. */
function viewWith(entries: unknown[], revision = 1) {
  return {
    revision, busy: false, entries, discardable: [], suggestions: [],
    scope: { fields: {}, examples: false, examplesMonths: 12, rows: 'all', replaceRules: false },
    consent: { message: true, rows: true, balances: true },
    balance: { obscure: false, active: null, namesSent: false },
    memory: [], startCommand: null, desktop: null, model: null,
    status: { available: true, enabled: true, connection: { state: 'ready', name: 'Claude Code' }, cacheExpiresAt: null, keepCacheWarm: false },
  } as never;
}

/** Die Ansicht: der erste Abruf liefert `first`, Neuladen (after null) liefert den jeweils aktuellen Stand, das Warten nie. */
function serve(client: ReturnType<typeof fakeApi>['client'], first: unknown) {
  let current = first;
  client.view.mockImplementation((after: number | null) => (after === null ? Promise.resolve(current as never) : pending()));
  return { set: (next: unknown) => { current = next; } };
}

function fixEntry(fix: Partial<BalanceFix>, stale = false) {
  const base: BalanceFix = {
    kind: 'edit', field: 'amount', reason: '', values: {}, missing: null, block: null, beforeCents: 0, afterCents: null,
    bookings: [{ id: 7, date: '2026-05-03', cents: -100, text: 'Test', accountId: 1, accountName: 'Giro', source: 'manual' }],
  };
  return { type: 'fix', messageId: 'm1', id: 'f1', stale, fix: { ...base, ...fix } };
}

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

test('askBalance füllt ein leeres Feld vor, zeigt den Fall und sendet nie', async () => {
  const { api, client } = fakeApi();
  render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(link).not.toBeNull());
  act(() => link!.askBalance!({ month: '2026-06', accountId: 1, from: null, accountName: 'Giro' }, false));
  await waitFor(() => expect(input().value).toBe(BALANCE_PROMPT));
  expect(screen.getByRole('button', REMOVE)).toBeTruthy();
  expect(client.send).not.toHaveBeenCalled();
});

test('askBalance überschreibt einen eigenen Text nicht', async () => {
  const { api } = fakeApi();
  render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  fireEvent.change(input(), { target: { value: 'Eigener Text' } });
  await waitFor(() => expect(link).not.toBeNull());
  act(() => link!.askBalance!({ month: '2026-06', accountId: null, from: null, accountName: null }, false));
  expect(input().value).toBe('Eigener Text');
});

test('ein Buchwechsel entfernt den Differenzfall', async () => {
  const { api } = fakeApi();
  const { rerender } = render(shell(api, 'privat'));
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(link).not.toBeNull());
  act(() => link!.askBalance!({ month: '2026-06', accountId: 1, from: null, accountName: 'Giro' }, false));
  expect(screen.getByRole('button', REMOVE)).toBeTruthy();
  rerender(shell(api, 'andere'));
  await waitFor(() => expect(screen.queryByRole('button', REMOVE)).toBeNull());
});

test('jeder Schritt des Auszugs-Imports entfernt den Differenzfall', async () => {
  const { api } = fakeApi();
  render(shell(api));
  fireEvent.click(toggle(), { detail: 1 });
  await waitFor(() => expect(link).not.toBeNull());
  act(() => link!.askBalance!({ month: '2026-06', accountId: 1, from: null, accountName: 'Giro' }, false));
  expect(screen.getByRole('button', REMOVE)).toBeTruthy();
  act(() => link!.setStep('files'));
  await waitFor(() => expect(screen.queryByRole('button', REMOVE)).toBeNull());
});

test('ausgeblendet: askBalance fehlt', async () => {
  const { api, client } = fakeApi();
  client.setEnabled.mockResolvedValue({ enabled: false } as never);
  render(shell(api));
  fireEvent.click(screen.getByRole('button', { name: 'Einstellungen' }));
  fireEvent.click(button());
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Assistent' })).toBeNull());
  await waitFor(() => expect(link?.askBalance).toBeUndefined());
});

describe('Karte „Buchung anzeigen“ und Sprung', () => {
  /** Ansicht mit einer Karte; `stale` markiert den Eintrag erst beim Neuladen. */
  function openWith(entry: unknown) {
    const { api, client } = fakeApi();
    serve(client, viewWith([entry]));
    render(shell(api));
    fireEvent.click(toggle(), { detail: 1 });
    return { client };
  }

  test('Buchung anzeigen wechselt zu den Buchungen, im Monat der Buchung, mit Sprung', async () => {
    openWith(fixEntry({}));
    fireEvent.click(await screen.findByRole('button', { name: 'Buchung anzeigen' }));
    await waitFor(() => expect(ledgerProps?.jump).toEqual({ n: 1, kind: 'show', id: 7 }));
    expect(ledgerProps!.month).toBe('2026-05');
  });

  test('Zusammenführen wechselt zu den Buchungen mit beiden Ids', async () => {
    openWith(fixEntry({
      kind: 'duplicate',
      field: null,
      bookings: [
        { id: 7, date: '2026-05-03', cents: -100, text: 'A', accountId: 1, accountName: 'Giro', source: 'manual' },
        { id: 9, date: '2026-06-03', cents: -100, text: 'B', accountId: 1, accountName: 'Giro', source: 'statement' },
      ],
    }));
    fireEvent.click(await screen.findByRole('button', { name: 'Als doppelt zusammenführen …' }));
    await waitFor(() => expect(ledgerProps?.jump).toEqual({ n: 1, kind: 'merge', ids: [7, 9] }));
    expect(ledgerProps!.month).toBe('2026-05');
  });

  test('veraltet nach dem Neuladen: die Seite wechselt nicht', async () => {
    const { api, client } = fakeApi();
    const served = serve(client, viewWith([fixEntry({})]));
    render(shell(api));
    fireEvent.click(toggle(), { detail: 1 });
    const button = await screen.findByRole('button', { name: 'Buchung anzeigen' });
    served.set(viewWith([fixEntry({}, true)], 2));
    const before = client.view.mock.calls.length;
    fireEvent.click(button);
    await waitFor(() => expect(client.view.mock.calls.length).toBeGreaterThan(before));
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(ledgerProps).toBeNull();
  });
});
