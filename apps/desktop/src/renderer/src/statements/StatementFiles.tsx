import { useState, type DragEvent } from 'react';
import type { UploadedStatement, StatementRejection } from '../api/statements';
import { t, type MessageKey } from '../i18n';
import { AnonymizeDialog, type AnonymizeBridge } from '../anonymize/AnonymizeDialog';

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
export function StatementFiles({ files, busy, error, onAdd, onRemove, anonymizeBridge }: {
  files: UploadedStatement[];
  busy: boolean;
  error: string | null;
  onAdd(list: File[]): void;
  onRemove(index: number): void;
  anonymizeBridge?: AnonymizeBridge;
}) {
  const [dragging, setDragging] = useState(false);
  const [anonymizeOpen, setAnonymizeOpen] = useState(false);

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

      {anonymizeBridge && (
        <section className="import-send" aria-labelledby="statements-send-title">
          <span className="import-send-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 2 11 13" />
              <path d="M22 2 15 22l-4-9-9-4 20-7z" />
            </svg>
          </span>
          <div>
            <h3 id="statements-send-title">{t('import.anonymize.title')}</h3>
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
