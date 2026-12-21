import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { t } from '../i18n';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const MAX_PAGES = 10;
const FALLBACK_WIDTH = 560;

type State = 'loading' | 'error' | 'ready';

/**
 * Zeigt die anonymisierte PDF als Seitenbilder (pdf.js auf canvas). Höchstens MAX_PAGES Seiten;
 * Dokument und Render-Tasks werden beim Unmount freigegeben.
 */
export function PdfPreview({ pdf, label }: { pdf: Uint8Array; label: string }) {
  const pagesRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>('loading');
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let active = true;
    // Das Ladeobjekt gibt das Dokument frei (destroy), nicht das Dokument selbst.
    let loadTask: pdfjs.PDFDocumentLoadingTask | null = null;
    const tasks: Array<{ cancel(): void }> = [];
    const host = pagesRef.current;
    host?.replaceChildren();
    setState('loading');

    (async () => {
      try {
        loadTask = pdfjs.getDocument({ data: new Uint8Array(pdf) });
        const doc = await loadTask.promise;
        if (!active) return;
        setTotal(doc.numPages);
        setState('ready');
        // Einmal messen; die CSS-Breite ist 100 %, die Bitmap folgt der Pixeldichte.
        const width = host?.clientWidth || FALLBACK_WIDTH;
        const dpr = window.devicePixelRatio || 1;
        const count = Math.min(doc.numPages, MAX_PAGES);
        for (let n = 1; n <= count; n++) {
          const page = await doc.getPage(n);
          if (!active) return;
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / base.width) * dpr });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.className = 'anon-page';
          canvas.setAttribute('aria-hidden', 'true');
          const context = canvas.getContext('2d');
          if (!context) throw new Error('no canvas context');
          host?.appendChild(canvas);
          const task = page.render({ canvas, canvasContext: context, viewport });
          tasks.push(task);
          await task.promise;
          if (!active) return;
        }
      } catch {
        if (active) setState('error');
      }
    })();

    return () => {
      active = false;
      for (const task of tasks) task.cancel();
      void loadTask?.destroy();
    };
  }, [pdf]);

  return (
    <div className="anon-pdf" tabIndex={0} aria-label={label}>
      {state === 'loading' && (
        <p className="hint" aria-live="polite">
          {t('anonymize.preview.loading')}
        </p>
      )}
      {state === 'error' && (
        <p role="alert" className="anon-warn">
          {t('anonymize.preview.error')}
        </p>
      )}
      <div className="anon-pages" ref={pagesRef} />
      {state === 'ready' && total > MAX_PAGES && (
        <p className="hint">{t('anonymize.preview.more', { count: total - MAX_PAGES })}</p>
      )}
    </div>
  );
}
