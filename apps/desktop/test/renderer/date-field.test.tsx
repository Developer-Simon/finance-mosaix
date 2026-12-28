import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { DateField } from '../../src/renderer/src/ui/DateField';

function Harness({ initial = '', onChange }: { initial?: string; onChange(v: string): void }) {
  const [value, setValue] = useState(initial);
  return <DateField label="Beginn" value={value} onChange={(v) => { setValue(v); onChange(v); }} />;
}
const input = () => screen.getByLabelText('Beginn') as HTMLInputElement;

describe('DateField', () => {
  test('nimmt deutsche und ISO-Schreibweise und meldet ISO', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.type(input(), '4.12.2025');
    expect(onChange).toHaveBeenLastCalledWith('2025-12-04');
    await user.tab();
    expect(input().value).toBe('04.12.2025');
    await user.clear(input());
    await user.type(input(), '2025-06-30');
    expect(onChange).toHaveBeenLastCalledWith('2025-06-30');
  });

  test('ein Datum, das es nicht gibt, meldet leer und markiert das Feld', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.type(input(), '31.02.2025');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(input().value).toBe('31.02.2025');
    expect(input().getAttribute('aria-invalid')).toBe('true');
  });

  test('Kalender: Tag wählen, Monat blättern, Pfeiltasten', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial="2025-12-15" onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Kalender öffnen' }));
    await user.click(screen.getByRole('button', { name: 'Nächster Monat' }));
    await user.click(screen.getByRole('button', { name: '2. Januar 2026' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-01-02');
    expect(input().value).toBe('02.01.2026');
    await user.click(screen.getByRole('button', { name: 'Kalender öffnen' }));
    await user.keyboard('{ArrowDown}{ArrowLeft}{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('2026-01-08');
  });

  test('ein von außen geleerter Wert leert das Feld', () => {
    const { rerender } = render(<DateField label="Beginn" value="2025-12-15" onChange={vi.fn()} />);
    rerender(<DateField label="Beginn" value="" onChange={vi.fn()} />);
    expect(input().value).toBe('');
  });

  test('Escape schließt nur den Kalender', async () => {
    const user = userEvent.setup();
    render(<Harness initial="2025-12-15" onChange={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Kalender öffnen' }));
    await user.keyboard('{Escape}');
    // Die Fläche blendet noch aus.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Kalender öffnen' }));
  });
});
