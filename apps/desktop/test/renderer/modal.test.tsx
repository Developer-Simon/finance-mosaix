import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { EXIT_MS, Modal } from '../../src/renderer/src/ui/Modal';
import { SelectMenu } from '../../src/renderer/src/ui/SelectMenu';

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

  test('ein deaktiviertes fieldset am Ende: Tab springt vom letzten aktiven Knopf zum ersten', () => {
    function Form() {
      return (
        <Modal open onClose={vi.fn()} label="Testdialog">
          <button>Erster</button>
          <button>Letzter</button>
          <fieldset disabled>
            <input aria-label="Gesperrt" />
          </fieldset>
        </Modal>
      );
    }
    render(<Form />);
    const first = screen.getByText('Erster');
    const last = screen.getByText('Letzter');
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  test('ein deaktiviertes fieldset am Ende: Shift+Tab vom ersten zum letzten aktiven Knopf', () => {
    function Form() {
      return (
        <Modal open onClose={vi.fn()} label="Testdialog">
          <button>Erster</button>
          <button>Letzter</button>
          <fieldset disabled>
            <input aria-label="Gesperrt" />
          </fieldset>
        </Modal>
      );
    }
    render(<Form />);
    const first = screen.getByText('Erster');
    const last = screen.getByText('Letzter');
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  test('Escape in einem inneren Element mit preventDefault ruft onClose nicht', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} inner />);
    fireEvent.keyDown(screen.getByText('Innen'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  test('Escape in einem offenen SelectMenu im Modal schließt nur das Menü', () => {
    const onClose = vi.fn();
    function Form() {
      const [value, setValue] = useState('a');
      return (
        <Modal open onClose={onClose} label="Testdialog">
          <SelectMenu
            label="Auswahl"
            value={value}
            choices={[{ value: 'a', label: 'Eins' }, { value: 'b', label: 'Zwei' }]}
            onChange={(v) => setValue(String(v))}
          />
        </Modal>
      );
    }
    render(<Form />);
    fireEvent.keyDown(screen.getByRole('button', { name: /Auswahl/ }), { key: 'ArrowDown' });
    const option = screen.getAllByRole('option')[0]!;
    fireEvent.keyDown(option, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  test('autoFocus-Kind: Fokus kehrt zum Auslöser zurück, Input beim Öffnen fokussiert', () => {
    vi.useFakeTimers();
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Auslöser</button>
          <Modal open={open} onClose={() => setOpen(false)} label="Testdialog">
            <input autoFocus aria-label="Name" />
          </Modal>
        </>
      );
    }
    render(<Page />);
    const trigger = screen.getByText('Auslöser');
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    fireEvent.keyDown(document, { key: 'Escape' });
    act(() => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(document.activeElement).toBe(trigger);
  });

  test('ein direkt mit open=true gemountetes Modal gibt den vorher fokussierten Knopf zurück', () => {
    function Page() {
      const [show, setShow] = useState(false);
      return (
        <>
          <button onClick={() => setShow(true)}>Auslöser</button>
          {show && (
            <Modal open onClose={() => setShow(false)} label="Testdialog">
              <button>Im Dialog</button>
            </Modal>
          )}
        </>
      );
    }
    render(<Page />);
    const trigger = screen.getByText('Auslöser');
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByText('Im Dialog'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
  });

  test('bei reduzierter Bewegung bleibt die Karte 150 ms für die Überblendung gemountet', () => {
    vi.useFakeTimers();
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      const view = render(<Modal open onClose={vi.fn()} label="Testdialog"><button>X</button></Modal>);
      view.rerender(<Modal open={false} onClose={vi.fn()} label="Testdialog"><button>X</button></Modal>);
      const card = () => document.querySelector('.modal-card');
      expect(card()).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(149);
      });
      expect(card()).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(card()).toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });
});
