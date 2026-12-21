import { useState, type DragEvent } from 'react';
import type { UploadedStatement, StatementRejection } from '../api/statements';
import { t, type MessageKey } from '../i18n';

/** Ablehnungsgrund mit Seite und Zeile, nur wenn vorhanden. */
function rejectionText(rejection: StatementRejection): string {
  const reason = t(`statements.reject.${rejection.reason}` as MessageKey);
  if (rejection.page === null) return reason;
  const place = rejection.line === null
    ? t('statements.rejectPage', { page: rejection.page })
    : t('statements.rejectAt', { page: rejection.page, line: rejection.line });
  return `${reason} ${place}`;
}

/** Dateischritt: PDFs wählen oder ablegen, je Datei das Ergebnis der Prüfung, Entfernen angenommener Dateien. */
export function StatementFiles({ files, busy, error, onAdd, onRemove }: {
  files: UploadedStatement[];
  busy: boolean;
  error: string | null;
  onAdd(list: File[]): void;
  onRemove(index: number): void;
}) {
  const [dragging, setDragging] = useState(false);

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const list = Array.from(event.dataTransfer.files);
    if (list.length > 0) onAdd(list);
  }

  return (
    <div className="statement-files">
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
          {t('statements.choose')}
          <input
            type="file"
            multiple
            accept="application/pdf,.pdf"
            onChange={(event) => {
              const list = Array.from(event.target.files ?? []);
              if (list.length > 0) onAdd(list);
              event.target.value = '';
            }}
          />
        </label>
        <span className="import-hint">{t('import.drop')}</span>
        {busy && <span className="statement-busy" role="status">{t('statements.checking')}</span>}
      </div>

      {error && <p className="import-error" role="alert">{error}</p>}

      {files.length > 0 && (
        <ul className="statement-list" aria-label={t('statements.list')}>
          {files.map((file, index) => (
            <li key={`${index}-${file.fileName}`} className={file.accepted ? 'statement-file' : 'statement-file rejected'}>
              <div className="statement-file-head">
                <span className="statement-file-name">{file.fileName}</span>
                {file.accepted && (
                  <button type="button" className="btn" onClick={() => onRemove(index)}>
                    {t('statements.remove')}
                  </button>
                )}
              </div>
              {file.accepted ? (
                <ul className="statement-accounts">
                  {file.accounts.map((account) => (
                    <li key={account.iban}>
                      <span>{account.name}</span>
                      <span className="statement-period">{t('statements.period', { from: account.from, to: account.to })}</span>
                      <span className="statement-lines">{t('import.rows', { n: account.lines })}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                file.rejection && <p className="statement-rejection" role="alert">{rejectionText(file.rejection)}</p>
              )}
            </li>
          ))}
        </ul>
      )}

    </div>
  );
}
