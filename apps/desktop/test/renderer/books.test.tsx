import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { AssistantApi } from '../../src/renderer/src/api/assistant';
import { ApiError, type Api } from '../../src/renderer/src/api/client';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { DepositsApi } from '../../src/renderer/src/api/deposits';
import type { ExportsApi } from '../../src/renderer/src/api/exports';
import type { ImportsApi } from '../../src/renderer/src/api/imports';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import type { ReportsApi } from '../../src/renderer/src/api/reports';
import type { StatementsApi } from '../../src/renderer/src/api/statements';
import { BookGate } from '../../src/renderer/src/books/BookGate';

afterEach(() => vi.unstubAllGlobals());

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };
const fakeApi = (over: Partial<Api> = {}): Api => ({
  listBooks: vi.fn().mockResolvedValue([]),
  createBook: vi.fn(async (name, password) => ({ id: 'privat', name, encrypted: password !== null, open: true })),
  openBook: vi.fn(async (id) => ({ id, name: 'Privat', encrypted: false, open: true })),
  closeBook: vi.fn().mockResolvedValue(undefined),
  setPassword: vi.fn().mockResolvedValue(undefined),
  ledger: vi.fn(() => ({ categories: async () => [] }) as unknown as LedgerApi),
  imports: vi.fn(() => ({}) as ImportsApi),
  exports: vi.fn(() => ({}) as ExportsApi),
  balances: vi.fn(() => ({}) as BalancesApi),
  deposits: vi.fn(() => ({}) as DepositsApi),
  portfolio: vi.fn(() => ({}) as PortfolioApi),
  statements: vi.fn(() => ({}) as StatementsApi),
  assistant: vi.fn(() => ({}) as AssistantApi),
  reports: vi.fn(() => ({ overview: () => new Promise(() => {}), wealth: () => new Promise(() => {}) }) as unknown as ReportsApi),
  ...over,
});

test('first start creates a book and validates the password', async () => {
  const api = fakeApi();
  const storage = memory();
  render(<BookGate api={api} storage={storage} />);
  await screen.findByText('Willkommen bei finance mosaix');
  await userEvent.type(screen.getByLabelText('Name'), 'Privat');
  await userEvent.click(screen.getByLabelText('Mit Passwort verschlüsseln'));
  expect(screen.getByText('Ohne Passwort lässt sich dieses Buch nicht mehr öffnen. Es gibt keine Wiederherstellung.')).toBeTruthy();
  await userEvent.type(screen.getByLabelText('Passwort'), 'kurz');
  expect(screen.getByText('Mindestens 8 Zeichen')).toBeTruthy();
  await userEvent.clear(screen.getByLabelText('Passwort'));
  await userEvent.type(screen.getByLabelText('Passwort'), 'geheim123');
  await userEvent.type(screen.getByLabelText('Passwort wiederholen'), 'geheim124');
  expect(screen.getByText('Passwörter stimmen nicht überein')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Haushaltsbuch anlegen' }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.clear(screen.getByLabelText('Passwort wiederholen'));
  await userEvent.type(screen.getByLabelText('Passwort wiederholen'), 'geheim123');
  await userEvent.click(screen.getByRole('button', { name: 'Haushaltsbuch anlegen' }));
  expect(api.createBook).toHaveBeenCalledWith('Privat', 'geheim123');
  await screen.findByRole('heading', { level: 1, name: 'Übersicht' });
  expect(storage.m.get('mosaix.lastBook')).toBe('privat');
});

test('opens the last plain book automatically', async () => {
  const api = fakeApi({ listBooks: vi.fn().mockResolvedValue([
    { id: 'a', name: 'A', encrypted: false, open: false },
    { id: 'privat', name: 'Privat', encrypted: false, open: false },
  ]) });
  const storage = memory();
  storage.setItem('mosaix.lastBook', 'privat');
  render(<BookGate api={api} storage={storage} />);
  await screen.findByRole('heading', { level: 1, name: 'Übersicht' });
  expect(api.openBook).toHaveBeenCalledWith('privat', null);
});

test('asks for the password of an encrypted book and shows wrong passwords', async () => {
  const openBook = vi.fn()
    .mockRejectedValueOnce(new ApiError(401, 'wrong_password', ''))
    .mockResolvedValueOnce({ id: 'tresor', name: 'Tresor', encrypted: true, open: true });
  const api = fakeApi({ listBooks: vi.fn().mockResolvedValue([{ id: 'tresor', name: 'Tresor', encrypted: true, open: false }]), openBook });
  render(<BookGate api={api} storage={memory()} />);
  await screen.findByText('„Tresor“ ist verschlüsselt');
  await userEvent.type(screen.getByLabelText('Passwort'), 'falsch123');
  await userEvent.click(screen.getByRole('button', { name: 'Öffnen' }));
  await screen.findByText('Falsches Passwort');
  expect((screen.getByLabelText('Passwort') as HTMLInputElement).value).toBe('');
  await userEvent.type(screen.getByLabelText('Passwort'), 'geheim123');
  await userEvent.click(screen.getByRole('button', { name: 'Öffnen' }));
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Übersicht'));
});

test('Escape schließt das Buchmenü mit demselben Weg, auf dem es aufging', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const user = userEvent.setup();
  const api = fakeApi({ listBooks: vi.fn().mockResolvedValue([
    { id: 'a', name: 'A', encrypted: false, open: false },
    { id: 'privat', name: 'Privat', encrypted: false, open: false },
  ]) });
  const storage = memory();
  storage.setItem('mosaix.lastBook', 'privat');
  render(<BookGate api={api} storage={storage} />);
  await screen.findByRole('heading', { level: 1, name: 'Übersicht' });
  await user.click(document.querySelector<HTMLButtonElement>('.book-switcher .book')!);
  expect(screen.getByRole('menu')).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('menu').className).toContain('closing');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
});

test('Neues Buch und Passwort sind modale Dialoge, Escape schließt sie, Formular ist beim Öffnen leer', async () => {
  const user = userEvent.setup();
  const api = fakeApi({ listBooks: vi.fn().mockResolvedValue([
    { id: 'privat', name: 'Privat', encrypted: false, open: false },
  ]) });
  const storage = memory();
  storage.setItem('mosaix.lastBook', 'privat');
  render(<BookGate api={api} storage={storage} />);
  await screen.findByRole('heading', { level: 1, name: 'Übersicht' });

  await user.click(document.querySelector<HTMLButtonElement>('.book-switcher .book')!);
  await user.click(screen.getByRole('menuitem', { name: 'Neues Haushaltsbuch …' }));
  const create = screen.getByRole('dialog', { name: 'Neues Haushaltsbuch …' });
  expect(create.classList.contains('modal-card')).toBe(true);
  await user.type(screen.getByLabelText('Name'), 'Entwurf');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await user.click(document.querySelector<HTMLButtonElement>('.book-switcher .book')!);
  await user.click(screen.getByRole('menuitem', { name: 'Neues Haushaltsbuch …' }));
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  await user.click(document.querySelector<HTMLButtonElement>('.book-switcher .book')!);
  await user.click(screen.getByRole('menuitem', { name: 'Passwort …' }));
  const password = screen.getByRole('dialog', { name: 'Passwort festlegen' });
  expect(password.classList.contains('modal-card')).toBe(true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('Sperrbildschirm: Lichtflächen hinter der Karte, die Karte ist ein Dialog', async () => {
  const api = fakeApi({ listBooks: vi.fn().mockResolvedValue([{ id: 'tresor', name: 'Tresor', encrypted: true, open: false }]) });
  const { container } = render(<BookGate api={api} storage={memory()} />);
  await screen.findByText('„Tresor“ ist verschlüsselt');
  // jsdom hat kein WebGL: es greift der Ersatz aus CSS-Flächen
  const glows = container.querySelectorAll('.lockscreen .lock-glow');
  expect(glows).toHaveLength(3);
  glows.forEach((g) => expect(g.getAttribute('aria-hidden')).toBe('true'));
  expect(screen.getByRole('dialog', { name: '„Tresor“ ist verschlüsselt' })).toBeTruthy();
});

test('vom Sperrbildschirm führt ein Weg zu den anderen Büchern', async () => {
  const api = fakeApi({
    listBooks: vi.fn().mockResolvedValue([
      { id: 'tresor', name: 'Tresor', encrypted: true, open: false },
      { id: 'privat', name: 'Privat', encrypted: false, open: false },
    ]),
    openBook: vi.fn().mockResolvedValue({ id: 'privat', name: 'Privat', encrypted: false, open: true }),
  });
  const storage = memory();
  storage.setItem('mosaix.lastBook', 'tresor');
  render(<BookGate api={api} storage={storage} />);
  await screen.findByText('„Tresor“ ist verschlüsselt');
  await userEvent.click(screen.getByRole('button', { name: 'Privat' }));
  await screen.findByRole('heading', { level: 1, name: 'Übersicht' });
  expect(api.openBook).toHaveBeenCalledWith('privat', null);
});
