import { useMemo, useState, type DragEvent } from 'react';
import type { Api } from '../api/client';
import type { LedgerApi } from '../api/ledger';
import { t, useLocale, type MessageKey } from '../i18n';
import type { ScreenId } from '../shell/nav';
import { AnonymizeDialog, type AnonymizeBridge } from '../anonymize/AnonymizeDialog';
import { ImportScreen } from './ImportScreen';
import { StatementImport } from '../statements/StatementImport';
import { kindOfFile, routeFiles, type ImportKind } from './importKind';

type Mode = { kind: ImportKind; files: File[] } | null;

/** Art der gerade gezogenen Dateien, soweit der Browser sie vor dem Ablegen verrät. */
function draggedKind(event: DragEvent): ImportKind | null {
  const kinds = Array.from(event.dataTransfer.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => kindOfFile({ name: '', type: item.type }));
  const first = kinds[0] ?? null;
  return first !== null && kinds.every((k) => k === first) ? first : null;
}

/** Ein Einstieg für alle Importe: Die Dateiendung bestimmt das Verfahren (.xlsx = Excel, .pdf = Kontoauszüge). */
export function ImportHub({ api, ledger, bookId, onNavigate, anonymizeBridge }: {
  api: Api;
  ledger: LedgerApi;
  bookId: string;
  onNavigate(screen: ScreenId, month: string): void;
  anonymizeBridge?: AnonymizeBridge;
}) {
  useLocale();
  const [mode, setMode] = useState<Mode>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [dragging, setDragging] = useState<ImportKind | 'unknown' | null>(null);
  const [anonymizeOpen, setAnonymizeOpen] = useState(false);
  const importsApi = useMemo(() => api.imports(bookId), [api, bookId]);
  // Die Kontoauszug-API entsteht erst, wenn PDFs ankommen, damit Shells ohne sie lauffähig bleiben.
  const statementsApi = useMemo(() => (mode?.kind === 'statements' ? api.statements(bookId) : null), [api, bookId, mode?.kind]);

  function accept(list: File[]) {
    const routing = routeFiles(list);
    if (!routing.ok) {
      setError(`import.hub.error.${routing.reason}` as MessageKey);
      return;
    }
    setError(null);
    setMode({ kind: routing.kind, files: routing.files });
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(null);
    accept(Array.from(event.dataTransfer.files));
  }

  const leave = () => setMode(null);

  if (mode?.kind === 'excel') {
    return (
      <div className="import-stage" key="excel">
        <ImportScreen api={importsApi} ledger={ledger} bookId={bookId} onNavigate={onNavigate} initialFile={mode.files[0]} onLeave={leave} />
      </div>
    );
  }
  if (mode?.kind === 'statements' && statementsApi) {
    return (
      <div className="import-stage" key="statements">
        <StatementImport
          api={statementsApi}
          ledger={ledger}
          portfolio={api.portfolio(bookId)}
          balances={api.balances(bookId)}
          onNavigate={onNavigate}
          initialFiles={mode.files}
          onLeave={leave}
        />
      </div>
    );
  }

  return (
    <div className="import-stage import-hub" key="hub">
      <div
        className={dragging ? 'import-drop import-hub-drop dragging' : 'import-drop import-hub-drop'}
        data-drag={dragging ?? undefined}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(draggedKind(event) ?? 'unknown');
        }}
        onDragLeave={() => setDragging(null)}
        onDrop={onDrop}
      >
        <h2 className="import-hub-title">{t('import.hub.title')}</h2>
        <label className="btn primary import-file">
          {t('import.hub.choose')}
          <input
            type="file"
            multiple
            accept=".xlsx,.pdf,application/pdf"
            onChange={(event) => {
              const list = Array.from(event.target.files ?? []);
              if (list.length > 0) accept(list);
              event.target.value = '';
            }}
          />
        </label>
        <span className="import-hint">{t('import.drop')}</span>
        <ul className="import-kinds">
          <li data-kind="excel">
            <b>{t('import.hub.excel')}</b>
            <span>{t('import.hub.excelHint')}</span>
          </li>
          <li data-kind="statements">
            <b>{t('import.hub.statements')}</b>
            <span>{t('import.hub.statementsHint')}</span>
          </li>
        </ul>
      </div>

      {error && <p className="import-error" role="alert">{t(error)}</p>}

      {anonymizeBridge && (
        <section className="import-send" aria-labelledby="import-send-title">
          <span className="import-send-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 2 11 13" />
              <path d="M22 2 15 22l-4-9-9-4 20-7z" />
            </svg>
          </span>
          <div>
            <h3 id="import-send-title">{t('import.anonymize.title')}</h3>
            <p>{t('import.anonymize.text')}</p>
          </div>
          <button type="button" className="btn primary" onClick={() => setAnonymizeOpen(true)}>
            {t('import.anonymize.button')}
          </button>
          <AnonymizeDialog open={anonymizeOpen} onClose={() => setAnonymizeOpen(false)} bridge={anonymizeBridge} />
        </section>
      )}
    </div>
  );
}
