import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import type { BookInfo } from '@mosaix/core';
import { BookSwitcher } from '../../src/renderer/src/books/BookSwitcher';
import { Modal } from '../../src/renderer/src/ui/Modal';

const privat = { id: 'privat', name: 'Privat', encrypted: false } as BookInfo;

function Page() {
  const [dialog, setDialog] = useState(false);
  return (
    <>
      <BookSwitcher
        books={[privat]}
        active={privat}
        onSwitch={vi.fn()}
        onNew={() => setDialog(true)}
        onPassword={vi.fn()}
        onLock={vi.fn()}
      />
      <Modal open={dialog} onClose={() => setDialog(false)} label="Neues Buch">
        <button>Im Dialog</button>
      </Modal>
    </>
  );
}

test('nach Schließen des Dialogs „Neues Buch“ per Escape ist der Buch-Knopf fokussiert', async () => {
  render(<Page />);
  const book = screen.getByRole('button', { name: /Privat/ });
  await userEvent.click(book);
  await userEvent.click(screen.getByRole('menuitem', { name: 'Neues Haushaltsbuch …' }));
  expect(document.activeElement).toBe(screen.getByText('Im Dialog'));
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(book));
});
