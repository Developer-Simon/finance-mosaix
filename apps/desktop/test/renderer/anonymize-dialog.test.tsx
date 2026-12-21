import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AnonymizeDialog } from '../../src/renderer/src/anonymize/AnonymizeDialog';
import { de } from '../../src/renderer/src/i18n/de';
import type { AnonymizeReply, MosaixBridge } from '../../src/preload/index';

vi.mock('../../src/renderer/src/anonymize/PdfPreview', () => ({
  PdfPreview: ({ pdf, label }: { pdf: Uint8Array; label: string }) => (
    <div data-testid="pdf-preview" data-bytes={pdf.byteLength} aria-label={label} />
  ),
}));

type Bridge = Pick<
  MosaixBridge,
  'anonymizeStatement' | 'anonymizeLeakReport' | 'anonymizeReveal' | 'anonymizeDiscard' | 'anonymizeOpenIssue'
>;

afterEach(() => {
  vi.restoreAllMocks();
});

function makeBridge() {
  return {
    anonymizeStatement: vi.fn(),
    anonymizeLeakReport: vi.fn().mockResolvedValue(null),
    anonymizeReveal: vi.fn().mockResolvedValue(undefined),
    anonymizeDiscard: vi.fn().mockResolvedValue(undefined),
    anonymizeOpenIssue: vi.fn().mockResolvedValue(undefined),
  };
}

// Kleine PDF-Attrappe mit "%PDF-" am Anfang; arrayBuffer wird fest gesetzt, damit jsdom-Versionen gleich laufen.
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
function pdf(name = 'auszug.pdf', type = 'application/pdf'): File {
  const file = new File([PDF_BYTES], name, { type });
  Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(PDF_BYTES.buffer.slice(0)) });
  return file;
}

function renderDialog(bridge: ReturnType<typeof makeBridge>, onClose = vi.fn(), open = true) {
  const view = render(<AnonymizeDialog open={open} onClose={onClose} bridge={bridge as Bridge} />);
  return { ...view, onClose };
}

function choose(container: HTMLElement, file: File) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, { target: { files: [file] } });
}

function startButton() {
  return screen.getByRole('button', { name: de['anonymize.start'] });
}

function okReply(over: Partial<Extract<AnonymizeReply, { ok: true }>> = {}): AnonymizeReply {
  return { ok: true, pdf: new Uint8Array([0x25, 0x50, 0x44, 0x46]), replacements: 47, folder: '/data/submissions/123', ...over };
}

// Bringt den Dialog mit einer PDF in den Schritt "Ergebnis" (ok).
async function reachOk(bridge: ReturnType<typeof makeBridge>, container: HTMLElement) {
  bridge.anonymizeStatement.mockResolvedValue(okReply());
  choose(container, pdf());
  fireEvent.click(startButton());
  await screen.findByRole('heading', { name: de['anonymize.ok.title'] });
}

// Bringt den Dialog in den Schritt "Leck".
async function reachLeak(bridge: ReturnType<typeof makeBridge>, container: HTMLElement) {
  bridge.anonymizeStatement.mockResolvedValue({ ok: false, reason: 'leak', leaks: 2 });
  choose(container, pdf());
  fireEvent.click(startButton());
  await screen.findByRole('heading', { name: de['anonymize.leak.title'] });
}

describe('AnonymizeDialog: Auswahl', () => {
  test('Anonymisieren ist deaktiviert, bis eine PDF gewählt wurde; das Namensfeld ist optional', () => {
    const bridge = makeBridge();
    renderDialog(bridge);
    expect(startButton().hasAttribute('disabled')).toBe(true);
    const names = screen.getByLabelText(de['anonymize.names']) as HTMLInputElement;
    expect(names.required).toBe(false);
  });

  test('nach der Wahl einer PDF ist Anonymisieren aktiv', () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    choose(container, pdf());
    expect(startButton().hasAttribute('disabled')).toBe(false);
  });

  test('eine Nicht-PDF-Datei zeigt eine Inline-Meldung und aktiviert nichts', () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    choose(container, pdf('notizen.txt', 'text/plain'));
    expect(screen.getByRole('alert').textContent).toBe(de['anonymize.error.notPdf']);
    expect(startButton().hasAttribute('disabled')).toBe(true);
  });

  test('eine Datei mit Endung .pdf ohne Typ gilt als PDF', () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    choose(container, pdf('auszug.PDF', ''));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(startButton().hasAttribute('disabled')).toBe(false);
  });

  test('Namen werden am Komma getrennt, getrimmt, leere fallen weg', async () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    bridge.anonymizeStatement.mockResolvedValue(okReply());
    fireEvent.change(screen.getByLabelText(de['anonymize.names']), { target: { value: ' Anna Muster , , Max ' } });
    choose(container, pdf());
    fireEvent.click(startButton());
    await waitFor(() => expect(bridge.anonymizeStatement).toHaveBeenCalledOnce());
    expect(bridge.anonymizeStatement).toHaveBeenCalledWith(expect.any(Uint8Array), ['Anna Muster', 'Max']);
  });

  test('ohne Namen wird eine leere Liste übergeben', async () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    bridge.anonymizeStatement.mockResolvedValue(okReply());
    choose(container, pdf());
    fireEvent.click(startButton());
    await waitFor(() => expect(bridge.anonymizeStatement).toHaveBeenCalledOnce());
    expect(bridge.anonymizeStatement).toHaveBeenCalledWith(expect.any(Uint8Array), []);
  });
});

describe('AnonymizeDialog: Fehlergründe der Bridge', () => {
  const reasons = [
    ['no-text', 'anonymize.error.noText'],
    ['unreadable', 'anonymize.error.unreadable'],
    ['too-large', 'anonymize.error.tooLarge'],
    ['not-pdf', 'anonymize.error.notPdf'],
    ['bad-input', 'anonymize.error.badInput'],
  ] as const;

  test.each(reasons)('Grund %s geht zurück zur Auswahl mit eigener Meldung', async (reason, key) => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    bridge.anonymizeStatement.mockResolvedValue({ ok: false, reason });
    choose(container, pdf());
    fireEvent.click(startButton());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(de[key]));
    expect(screen.getByRole('heading', { name: de['anonymize.title'] })).toBeTruthy();
    expect(startButton()).toBeTruthy();
  });
});

describe('AnonymizeDialog: Erfolg', () => {
  test('zeigt die PDF-Vorschau mit den Bytes der anonymisierten PDF, kein Textlayout und die Anzahl Ersetzungen', async () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    bridge.anonymizeStatement.mockResolvedValue(okReply({ pdf: new Uint8Array([9, 8, 7, 6, 5]), replacements: 47 }));
    choose(container, pdf());
    fireEvent.click(startButton());
    await screen.findByRole('heading', { name: de['anonymize.ok.title'] });
    const preview = screen.getByTestId('pdf-preview');
    expect(preview.getAttribute('data-bytes')).toBe('5');
    expect(preview.getAttribute('aria-label')).toBe(de['anonymize.ok.previewLabel']);
    expect(container.querySelector('pre')).toBeNull();
    expect(screen.getByText(/47 Werte ersetzt/)).toBeTruthy();
  });

  test('Ordner zeigen ruft anonymizeReveal mit dem Ordner', async () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    await reachOk(bridge, container);
    fireEvent.click(screen.getByRole('button', { name: de['anonymize.ok.reveal'] }));
    expect(bridge.anonymizeReveal).toHaveBeenCalledWith('/data/submissions/123');
  });

  test('Als Issue einsenden ruft anonymizeOpenIssue und zeigt den Schritt sent', async () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    await reachOk(bridge, container);
    fireEvent.click(screen.getByRole('button', { name: de['anonymize.ok.submit'] }));
    expect(bridge.anonymizeOpenIssue).toHaveBeenCalledWith('/data/submissions/123');
    await screen.findByRole('heading', { name: de['anonymize.sent.title'] });
    expect(screen.getByText(/statement-123\.anon\.pdf/)).toBeTruthy();
  });

  test('Verwerfen ruft anonymizeDiscard und schließt', async () => {
    const bridge = makeBridge();
    const { container, onClose } = renderDialog(bridge);
    await reachOk(bridge, container);
    fireEvent.click(screen.getByRole('button', { name: de['anonymize.ok.discard'] }));
    expect(bridge.anonymizeDiscard).toHaveBeenCalledWith('/data/submissions/123');
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('AnonymizeDialog: Leck', () => {
  test('ohne Einsende-Knopf im DOM', async () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    await reachLeak(bridge, container);
    expect(screen.queryByRole('button', { name: de['anonymize.ok.submit'] })).toBeNull();
    expect(screen.getByText(/In 2 Stellen/)).toBeTruthy();
  });

  test('Bericht ansehen holt den Bericht und zeigt ihn als Text', async () => {
    const bridge = makeBridge();
    bridge.anonymizeLeakReport.mockResolvedValue('Fund: <i>Erika</i>');
    const { container } = renderDialog(bridge);
    await reachLeak(bridge, container);
    fireEvent.click(screen.getByRole('button', { name: de['anonymize.leak.report'] }));
    await waitFor(() => expect(container.querySelector('pre')?.textContent).toBe('Fund: <i>Erika</i>'));
    expect(bridge.anonymizeLeakReport).toHaveBeenCalledOnce();
  });

  test('Namen ergänzen geht zurück zur Auswahl und behält die Datei', async () => {
    const bridge = makeBridge();
    const { container } = renderDialog(bridge);
    await reachLeak(bridge, container);
    fireEvent.click(screen.getByRole('button', { name: de['anonymize.leak.addNames'] }));
    await screen.findByRole('heading', { name: de['anonymize.title'] });
    expect(startButton().hasAttribute('disabled')).toBe(false);
  });
});

describe('AnonymizeDialog: Schließen während eines Laufs', () => {
  test('ein spätes ok nach dem Schließen wird verworfen, ohne Zustand und ohne React-Warnung', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bridge = makeBridge();
    let resolve!: (reply: AnonymizeReply) => void;
    bridge.anonymizeStatement.mockReturnValue(new Promise<AnonymizeReply>((r) => (resolve = r)));
    const { container, rerender } = renderDialog(bridge);
    choose(container, pdf());
    fireEvent.click(startButton());
    rerender(<AnonymizeDialog open={false} onClose={vi.fn()} bridge={bridge as Bridge} />);
    await act(async () => {
      resolve(okReply({ folder: '/data/submissions/999' }));
    });
    await waitFor(() => expect(bridge.anonymizeDiscard).toHaveBeenCalledWith('/data/submissions/999'));
    expect(bridge.anonymizeReveal).not.toHaveBeenCalled();
    expect(bridge.anonymizeOpenIssue).not.toHaveBeenCalled();
    expect(container.querySelector('pre')).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('AnonymizeDialog: Escape', () => {
  test('schließt in der Auswahl', () => {
    const bridge = makeBridge();
    const { onClose } = renderDialog(bridge);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('schließt im Schritt run', async () => {
    const bridge = makeBridge();
    const { container, onClose } = renderDialog(bridge);
    bridge.anonymizeStatement.mockReturnValue(new Promise(() => {}));
    choose(container, pdf());
    fireEvent.click(startButton());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('schließt im Schritt ok', async () => {
    const bridge = makeBridge();
    const { container, onClose } = renderDialog(bridge);
    await reachOk(bridge, container);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  test('schließt im Schritt leak', async () => {
    const bridge = makeBridge();
    const { container, onClose } = renderDialog(bridge);
    await reachLeak(bridge, container);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
