import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { RateField } from '../../src/renderer/src/accounts/RateField';
import { setLocale } from '../../src/renderer/src/i18n';

beforeEach(() => {
  setLocale('de');
});

function renderField(changes = [{ from: '2026-06-01', rateMilli: 2500 }], onChanges = vi.fn(async () => true)) {
  render(<RateField saved={1800} onSave={async () => true} hint={false} changes={changes} onChanges={onChanges} />);
  return { onChanges };
}

describe('Zinsänderungen im Konto', () => {
  test('eine neue Änderung wird sortiert mit der ganzen Liste gespeichert', async () => {
    const { onChanges } = renderField();
    fireEvent.change(screen.getByLabelText('Gültig ab'), { target: { value: '2026-03-01' } });
    fireEvent.change(screen.getByLabelText('Neuer Satz in %'), { target: { value: '2,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    expect(onChanges).toHaveBeenCalledWith([
      { from: '2026-03-01', rateMilli: 2000 },
      { from: '2026-06-01', rateMilli: 2500 },
    ]);
  });

  test('ein gleiches Datum ersetzt den Eintrag', async () => {
    const { onChanges } = renderField();
    fireEvent.change(screen.getByLabelText('Gültig ab'), { target: { value: '2026-06-01' } });
    fireEvent.change(screen.getByLabelText('Neuer Satz in %'), { target: { value: '3,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    expect(onChanges).toHaveBeenCalledWith([{ from: '2026-06-01', rateMilli: 3000 }]);
  });

  test('Hinzufügen ist gesperrt, solange Datum oder Satz fehlen', () => {
    renderField([]);
    const add = screen.getByRole('button', { name: 'Hinzufügen' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Gültig ab'), { target: { value: '2026-03-01' } });
    expect(add.disabled).toBe(true);
  });

  test('Entfernen schickt die Liste ohne diesen Eintrag', () => {
    const { onChanges } = renderField();
    expect(screen.getByText('ab 01.06.2026 · 2,50 %')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zinsänderung ab 01.06.2026 entfernen' }));
    expect(onChanges).toHaveBeenCalledWith([]);
  });
});
