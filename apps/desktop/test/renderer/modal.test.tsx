import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { EXIT_MS, Modal } from '../../src/renderer/src/ui/Modal';

afterEach(() => {
  vi.useRealTimers();
});

function Harness({ onClose, inner }: { onClose: () => void; inner?: boolean }) {
  return (
    <Modal open onClose={onClose} label="Testdialog">
      {inner ? (
        <button onKeyDown={(e) => e.preventDefault()}>Innen</button>
      ) : (
        <>
          <button>Erster</button>
          <button>Letzter</button>
        </>
      )}
    </Modal>
  );
}

describe('Modal', () => {
  test('Escape ruft onClose', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('Klick auf den Hintergrund ruft onClose, Klick auf die Karte nicht', () => {
    const onClose = vi.fn();
    const { container } = render(<Harness onClose={onClose} />);
    const scrim = container.querySelector('.modal-scrim')!;
    const card = container.querySelector('.modal-card')!;
    expect(card.getAttribute('role')).toBe('dialog');
    expect(card.getAttribute('aria-modal')).toBe('true');
    expect(card.getAttribute('aria-label')).toBe('Testdialog');
    fireEvent.pointerDown(card);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(scrim);
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('Tab vom letzten Knopf springt zum ersten', () => {
    render(<Harness onClose={vi.fn()} />);
    const first = screen.getByText('Erster');
    const last = screen.getByText('Letzter');
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  test('nach open=false hat der vorherige Auslöser wieder den Fokus', () => {
    vi.useFakeTimers();
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Auslöser</button>
          <Modal open={open} onClose={() => setOpen(false)} label="Testdialog">
            <button>Im Dialog</button>
          </Modal>
        </>
      );
    }
    render(<Page />);
    const trigger = screen.getByText('Auslöser');
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByText('Im Dialog'));
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(document.activeElement).toBe(trigger);
  });

  test('Escape in einem inneren Element mit preventDefault ruft onClose nicht', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} inner />);
    fireEvent.keyDown(screen.getByText('Innen'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });
});
