import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { AppShell } from '../../src/renderer/src/shell/AppShell';

test('shows logo, book switcher and navigation in order', () => {
  render(<AppShell bookName="Privat" bookSwitcher={<button>Privat</button>} />);
  expect(screen.getByRole('img', { name: 'finance mosaix' })).toBeTruthy();
  const labels = screen.getAllByRole('button', { name: /^(Übersicht|Buchungen|Verlauf|Geldfluss|Excel-Import|Excel erzeugen|Kategorien)$/ }).map((b) => b.textContent);
  expect(labels).toEqual(['Übersicht', 'Buchungen', 'Verlauf', 'Geldfluss', 'Excel-Import', 'Excel erzeugen', 'Kategorien']);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Übersicht');
});

test('switches screens immediately', async () => {
  render(<AppShell bookName="Privat" bookSwitcher={null} />);
  await userEvent.click(screen.getByRole('button', { name: 'Geldfluss' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Geldfluss');
  expect(screen.getByRole('button', { name: 'Geldfluss' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByText('„Geldfluss“ folgt in einer der nächsten Etappen.')).toBeTruthy();
});
