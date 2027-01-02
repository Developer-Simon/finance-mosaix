import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { SplitRowDialog } from '../../src/renderer/src/import/SplitRowDialog';
import { setLocale } from '../../src/renderer/src/i18n';

beforeEach(() => {
  setLocale('de');
});

test('Übernehmen ist gesperrt, bis die Teile den Zeilenbetrag ergeben', async () => {
  const onSave = vi.fn();
  render(<SplitRowDialog cents={-5000} text="Einkauf" categoryId={null} categories={[]} initial={undefined} onSave={onSave} onClose={vi.fn()} />);
  const amounts = screen.getAllByRole('textbox', { name: /Betrag/ });
  const save = screen.getByRole('button', { name: 'Übernehmen' }) as HTMLButtonElement;
  await userEvent.clear(amounts[0]!);
  await userEvent.type(amounts[0]!, '-30');
  expect(save.disabled).toBe(true);
  await userEvent.type(amounts[1]!, '-20');
  expect(save.disabled).toBe(false);
  await userEvent.click(save);
  expect(onSave.mock.calls[0]![0].map((p: { cents: number }) => p.cents)).toEqual([-3000, -2000]);
});
