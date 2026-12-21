import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PdfPreview } from '../../src/renderer/src/anonymize/PdfPreview';
import { de } from '../../src/renderer/src/i18n/de';

const pdfjs = vi.hoisted(() => ({ getDocument: vi.fn() }));

vi.mock('pdfjs-dist/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: pdfjs.getDocument,
}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.js' }));

afterEach(() => {
  vi.restoreAllMocks();
  pdfjs.getDocument.mockReset();
});

function makeDoc(numPages: number) {
  const page = {
    getViewport: () => ({ width: 600, height: 800 }),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
  };
  return {
    numPages,
    getPage: vi.fn(async () => page),
  };
}

// Ladeobjekt wie pdfjs: promise für das Dokument, destroy gibt es frei.
function load(doc: ReturnType<typeof makeDoc>) {
  const task = { promise: Promise.resolve(doc), destroy: vi.fn(async () => {}) };
  pdfjs.getDocument.mockReturnValue(task);
  return task;
}

describe('PdfPreview', () => {
  test('zeigt zuerst den Ladetext, danach ein Canvas pro Seite', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    const doc = makeDoc(2);
    let resolve!: (value: typeof doc) => void;
    pdfjs.getDocument.mockReturnValue({ promise: new Promise((r) => (resolve = r)), destroy: vi.fn(async () => {}) });
    render(<PdfPreview pdf={new Uint8Array([1, 2, 3])} label="Vorschau" />);
    const region = screen.getByLabelText('Vorschau');
    expect(screen.getByText(de['anonymize.preview.loading'])).toBeTruthy();
    expect(region.querySelectorAll('canvas')).toHaveLength(0);

    resolve(doc);
    await waitFor(() => expect(region.querySelectorAll('canvas.anon-page')).toHaveLength(2));
    expect(screen.queryByText(de['anonymize.preview.loading'])).toBeNull();
    expect(region.querySelectorAll('canvas[aria-hidden="true"]')).toHaveLength(2);
  });

  test('rendert höchstens 10 Seiten und nennt die Restzahl', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    const doc = makeDoc(12);
    load(doc);
    render(<PdfPreview pdf={new Uint8Array([1])} label="Vorschau" />);
    await waitFor(() => expect(doc.getPage).toHaveBeenCalledTimes(10));
    expect(doc.getPage).not.toHaveBeenCalledWith(11);
    await screen.findByText(/\+2 weitere Seiten/);
    expect(screen.getByLabelText('Vorschau').querySelectorAll('canvas')).toHaveLength(10);
  });

  test('bei einem Ladefehler erscheint die Fehlermeldung als alert, ohne Canvas', async () => {
    pdfjs.getDocument.mockReturnValue({ promise: Promise.reject(new Error('kaputt')), destroy: vi.fn(async () => {}) });
    const { container } = render(<PdfPreview pdf={new Uint8Array([1])} label="Vorschau" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(de['anonymize.preview.error']);
    expect(container.querySelectorAll('canvas')).toHaveLength(0);
  });

  test('beim Unmount wird das Dokument freigegeben', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    const doc = makeDoc(1);
    const task = load(doc);
    const { unmount } = render(<PdfPreview pdf={new Uint8Array([1])} label="Vorschau" />);
    await waitFor(() => expect(doc.getPage).toHaveBeenCalledOnce());
    unmount();
    expect(task.destroy).toHaveBeenCalledOnce();
  });
});
