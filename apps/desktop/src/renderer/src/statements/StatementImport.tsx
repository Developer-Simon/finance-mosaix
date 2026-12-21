import { useRef, useState } from 'react';
import type { LedgerApi } from '../api/ledger';
import type { UploadedStatement, StatementsApi } from '../api/statements';
import { errorText, t } from '../i18n';
import type { ScreenId } from '../shell/nav';
import type { AnonymizeBridge } from '../anonymize/AnonymizeDialog';
import { StatementFiles } from './StatementFiles';
import { StatementAccounts } from './StatementAccounts';

type Step = 'files' | 'accounts';

/** Reihenfolge der Auszüge wie hochgeladen; eine identische Datei erscheint nur einmal. */
function sameAccepted(a: UploadedStatement, b: UploadedStatement): boolean {
  return a.accepted && b.accepted && a.fileName === b.fileName && JSON.stringify(a.accounts) === JSON.stringify(b.accounts);
}

export function StatementImport({ api, anonymizeBridge }: {
  api: StatementsApi;
  ledger: LedgerApi;
  onNavigate(screen: ScreenId, month: string): void;
  anonymizeBridge?: AnonymizeBridge;
}) {
  const [step, setStep] = useState<Step>('files');
  const [files, setFiles] = useState<UploadedStatement[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Die Sitzung entsteht mit dem ersten Upload, nicht schon beim Öffnen des Reiters.
  const importId = useRef<string | null>(null);

  async function ensureImport(): Promise<string> {
    if (importId.current === null) {
      importId.current = (await api.start()).importId;
    }
    return importId.current;
  }

  async function onAdd(list: File[]) {
    setError(null);
    setBusy(true);
    try {
      const id = await ensureImport();
      // Nacheinander, damit die Reihenfolge der Dateien und die Indizes der Sitzung stimmen.
      for (const file of list) {
        const result = await api.addFile(id, file);
        setFiles((prev) => (result.accepted && prev.some((f) => sameAccepted(f, result)) ? prev : [...prev, result]));
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(index: number) {
    const id = importId.current;
    if (id === null) return;
    // Der Index der Sitzung zählt nur angenommene Dateien.
    const sessionIndex = files.slice(0, index).filter((f) => f.accepted).length;
    setError(null);
    try {
      await api.removeFile(id, sessionIndex);
      setFiles((prev) => prev.filter((_, i) => i !== index));
    } catch (err) {
      setError(errorText(err));
    }
  }

  const anyAccepted = files.some((f) => f.accepted);

  return (
    <div className="import-step statements">
      {step === 'files' && (
        <>
          <StatementFiles
            files={files}
            busy={busy}
            error={error}
            onAdd={(list) => void onAdd(list)}
            onRemove={(index) => void onRemove(index)}
            anonymizeBridge={anonymizeBridge}
          />
          <div className="statement-actions">
            <button type="button" className="btn primary" disabled={!anyAccepted || busy} onClick={() => setStep('accounts')}>
              {t('import.next')}
            </button>
          </div>
        </>
      )}
      {step === 'accounts' && <StatementAccounts />}
    </div>
  );
}
