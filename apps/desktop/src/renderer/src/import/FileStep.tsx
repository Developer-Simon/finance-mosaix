import { useState, type DragEvent } from 'react';
import { ApiError } from '../api/client';
import type { ImportSession, ImportsApi } from '../api/imports';
import { errorText, t } from '../i18n';
import { AnonymizeDialog, type AnonymizeBridge } from '../anonymize/AnonymizeDialog';

function lastImportName(bookId: string): string | null {
  try {
    return globalThis.localStorage?.getItem(`mosaix.lastImport.${bookId}`) ?? null;
  } catch {
    return null;
  }
}

export function FileStep({ api, bookId, onUploaded, anonymizeBridge }: {
  api: ImportsApi;
  bookId: string;
  onUploaded(session: ImportSession): void;
  anonymizeBridge?: AnonymizeBridge;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [last] = useState(() => lastImportName(bookId));
  const [anonymizeOpen, setAnonymizeOpen] = useState(false);

  async function send(file: File) {
    setError(null);
    setProgress(0);
    try {
      onUploaded(await api.upload(file, setProgress));
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'invalid_file' ? t('import.error.invalidFile') : errorText(err));
    } finally {
      setProgress(null);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void send(file);
  }

  return (
    <div className="import-step">
      <div
        className={dragging ? 'import-drop dragging' : 'import-drop'}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <label className="btn primary import-file">
          {t('import.choose')}
          <input
            type="file"
            accept=".xlsx"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void send(file);
              event.target.value = '';
            }}
          />
        </label>
        <span className="import-hint">{t('import.drop')}</span>
        {progress !== null && (
          <div className="import-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="import-progress-bar" style={{ transform: `scaleX(${progress})` }} />
          </div>
        )}
      </div>
      {anonymizeBridge && (
        <button type="button" className="btn" onClick={() => setAnonymizeOpen(true)}>
          {t('import.anonymize.link')}
        </button>
      )}
      {error && <p className="import-error" role="alert">{error}</p>}
      {last && <p className="import-last">{t('import.last', { name: last })}</p>}
      {anonymizeBridge && (
        <AnonymizeDialog open={anonymizeOpen} onClose={() => setAnonymizeOpen(false)} bridge={anonymizeBridge} />
      )}
    </div>
  );
}
