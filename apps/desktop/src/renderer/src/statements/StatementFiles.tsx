import { useState, type DragEvent } from 'react';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import type { DocumentSummary, DraftBalances, StatementDraft, UploadedStatement, StatementRejection } from '../api/statements';
import { t, type MessageKey } from '../i18n';
import { formatEuro } from '../reports/format';
import { formatDate } from '../deposits/format';

/** Ablehnungsgrund mit Seite und Zeile, nur wenn vorhanden. */
function rejectionText(rejection: StatementRejection): string {
  const reason = t(`statements.reject.${rejection.reason}` as MessageKey);
  if (rejection.page === null) return reason;
  const place = rejection.line === null
    ? t('statements.rejectPage', { page: rejection.page })
    : t('statements.rejectAt', { page: rejection.page, line: rejection.line });
  return `${reason} ${place}`;
}

/** Art eines Belegs; eine Abrechnung ist eine Dividende, wenn ihre Art das sagt. */
function documentLabel(document: DocumentSummary): string {
  if (document.form === 'trade') {
    if (document.kind === 'buy') return t('statements.document.buy');
    if (document.kind === 'sell') return t('statements.document.sell');
    return t(document.kind === 'dividend' ? 'statements.document.dividend' : 'statements.document.trade');
  }
  return t(`statements.document.${document.form}` as MessageKey);
}

/** Anzahl der Positionen, nur bei Depotauszügen und Depotübertrag; sonst null. */
function positionsText(document: DocumentSummary): string | null {
  if (document.form !== 'holdings' && document.form !== 'transfer') return null;
  const n = document.positions.length;
  return n === 1 ? t('statements.document.position') : t('statements.document.positions', { n });
}

/** Betrag aus dem Feld in Cent, null bei ungültiger Eingabe. */
function centsOf(text: string): number | null {
  try {
    return parseAmountInput(text).cents;
  } catch {
    return null;
  }
}

/** Eingabefelder je Konto des Entwurfs; vorbelegt mit den gelesenen Salden. */
function DraftFix({ draft, onAccept }: {
  draft: StatementDraft;
  onAccept(balances: DraftBalances): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [texts, setTexts] = useState<Record<string, { opening: string; closing: string }>>(() =>
    Object.fromEntries(
      draft.accounts.map((a) => [a.iban, { opening: formatCents(a.openingCents), closing: formatCents(a.closingCents) }]),
    ),
  );

  const parsed = draft.accounts.map((a) => ({
    iban: a.iban,
    opening: centsOf(texts[a.iban]?.opening ?? ''),
    closing: centsOf(texts[a.iban]?.closing ?? ''),
  }));
  const valid = parsed.every((p) => p.opening !== null && p.closing !== null);

  async function accept() {
    if (!valid || busy) return;
    const balances: DraftBalances = {};
    for (const p of parsed) {
      balances[p.iban] = { openingCents: p.opening!, closingCents: p.closing! };
    }
    setBusy(true);
    setFailed(false);
    try {
      await onAccept(balances);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn draft-trigger" aria-expanded="false" onClick={() => setOpen(true)}>
        {t('statements.draft.fix')}
      </button>
    );
  }

  return (
    <div className="statement-draft">
      <ul className="draft-accounts">
        {draft.accounts.map((account, i) => {
          const values = texts[account.iban] ?? { opening: '', closing: '' };
          const opening = parsed[i]?.opening ?? null;
          const closing = parsed[i]?.closing ?? null;
          const computed = opening === null ? '–' : formatEuro(opening + account.sumCents);
          const closingShown = closing === null ? '–' : formatEuro(closing);
          // Die Rechnung geht auf, wenn Anfangssaldo plus Umsätze den Endsaldo ergeben.
          const balanced = opening !== null && closing !== null && opening + account.sumCents === closing;
          return (
            <li key={account.iban} className="draft-account">
              <div className="draft-account-head">
                <strong>{account.name}</strong>
                <span className="statement-period">{account.iban}</span>
              </div>
              <label className="draft-field">
                <span className="account-label">{t('statements.draft.opening')}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={values.opening}
                  aria-invalid={opening === null || undefined}
                  onChange={(event) =>
                    setTexts((prev) => ({ ...prev, [account.iban]: { ...values, opening: event.target.value } }))
                  }
                />
              </label>
              <label className="draft-field">
                <span className="account-label">{t('statements.draft.closing')}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={values.closing}
                  aria-invalid={closing === null || undefined}
                  onChange={(event) =>
                    setTexts((prev) => ({ ...prev, [account.iban]: { ...values, closing: event.target.value } }))
                  }
                />
              </label>
              <p className={balanced ? 'draft-hint balanced' : 'draft-hint'}>
                {t('statements.draft.hint', {
                  sum: formatEuro(account.sumCents),
                  computed,
                  closing: closingShown,
                })}
              </p>
              <div className="draft-quick">
                <button
                  type="button"
                  className="btn draft-quick-btn"
                  disabled={closing === null || closing - account.sumCents === opening}
                  onClick={() =>
                    closing !== null &&
                    setTexts((prev) => ({ ...prev, [account.iban]: { ...values, opening: formatCents(closing - account.sumCents) } }))
                  }
                >
                  {t('statements.draft.calcOpening')}
                </button>
                <button
                  type="button"
                  className="btn draft-quick-btn"
                  disabled={opening === null || opening + account.sumCents === closing}
                  onClick={() =>
                    opening !== null &&
                    setTexts((prev) => ({ ...prev, [account.iban]: { ...values, closing: formatCents(opening + account.sumCents) } }))
                  }
                >
                  {t('statements.draft.calcClosing')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {failed && <p className="import-error" role="alert">{t('statements.draft.error')}</p>}
      <div className="draft-actions">
        <button type="button" className="btn primary" disabled={!valid || busy} onClick={() => void accept()}>
          {t('statements.draft.accept')}
        </button>
      </div>
    </div>
  );
}

/** Dateischritt: PDFs wählen oder ablegen, je Datei das Ergebnis der Prüfung, Entfernen angenommener Dateien. */
export function StatementFiles({ files, busy, error, onAdd, onRemove, onAcceptDraft }: {
  files: UploadedStatement[];
  busy: boolean;
  error: string | null;
  onAdd(list: File[]): void;
  onRemove(index: number): void;
  /** Übernimmt die korrigierten Salden eines abgelehnten Entwurfs; wirft bei Fehler. */
  onAcceptDraft(index: number, balances: DraftBalances): Promise<void>;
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
              {file.accepted && file.document ? (
                <ul className="statement-accounts">
                  <li>
                    <span>{documentLabel(file.document)}</span>
                    {file.document.date && <span className="statement-period">{formatDate(file.document.date)}</span>}
                    {positionsText(file.document) && <span className="statement-lines">{positionsText(file.document)}</span>}
                  </li>
                </ul>
              ) : file.accepted && file.confirmation !== null ? (
                <ul className="statement-accounts">
                  <li>
                    <span>{file.confirmation.bank}</span>
                    <span className="statement-period">{formatEuro(file.confirmation.principalCents)}</span>
                    <span className="statement-lines">{t('statements.confirmation.due', { date: formatDate(file.confirmation.maturity) })}</span>
                  </li>
                </ul>
              ) : file.accepted ? (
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
                <>
                  {file.rejection && <p className="statement-rejection" role="alert">{rejectionText(file.rejection)}</p>}
                  {file.draft !== null && (
                    <DraftFix draft={file.draft} onAccept={(balances) => onAcceptDraft(index, balances)} />
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

    </div>
  );
}
