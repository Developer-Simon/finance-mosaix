import { useEffect, useRef, useState } from 'react';
import type { Account } from '@mosaix/core';
import type { AccountChoices, StatementAccountProposal } from '@mosaix/core/statements';
import type { LedgerApi } from '../api/ledger';
import type { UploadedStatement, StatementsApi } from '../api/statements';
import { errorText, t } from '../i18n';
import type { ScreenId } from '../shell/nav';
import type { AnonymizeBridge } from '../anonymize/AnonymizeDialog';
import { StatementFiles } from './StatementFiles';
import { StatementAccounts } from './StatementAccounts';

type Step = 'files' | 'accounts' | 'preview';

/** Reihenfolge der Auszüge wie hochgeladen; eine identische Datei erscheint nur einmal. */
function sameAccepted(a: UploadedStatement, b: UploadedStatement): boolean {
  return a.accepted && b.accepted && a.fileName === b.fileName && JSON.stringify(a.accounts) === JSON.stringify(b.accounts);
}

/** Platzhalter bis zur Vorschau: lädt den Plan, zeigt aber noch keine Prüfung. */
function PreviewPlaceholder({ api, importId, choices }: { api: StatementsApi; importId: string; choices: AccountChoices }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api.preview(importId, choices).then(
      () => alive && setLoading(false),
      (err: unknown) => alive && setError(errorText(err)),
    );
    return () => {
      alive = false;
    };
  }, [api, importId, choices]);

  if (error !== null) return <p className="statement-rejection" role="alert">{error}</p>;
  return <p className="statement-busy" role="status">{loading ? t('statements.previewLoading') : t('statements.previewPending')}</p>;
}

export function StatementImport({ api, ledger, anonymizeBridge }: {
  api: StatementsApi;
  ledger: LedgerApi;
  onNavigate(screen: ScreenId, month: string): void;
  anonymizeBridge?: AnonymizeBridge;
}) {
  const [step, setStep] = useState<Step>('files');
  const [files, setFiles] = useState<UploadedStatement[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<StatementAccountProposal[]>([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<Account[]>([]);
  const [choices, setChoices] = useState<AccountChoices>({});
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

  // Sind alle Konten schon zugeordnet, entfällt der Konten-Schritt.
  async function onNextFiles() {
    const id = importId.current;
    if (id === null) return;
    setError(null);
    setBusy(true);
    try {
      const [list, accounts] = await Promise.all([api.accounts(id), ledger.accounts()]);
      setProposals(list);
      setLedgerAccounts(accounts);
      if (list.every((p) => p.settled)) {
        setChoices({});
        setStep('preview');
      } else {
        setStep('accounts');
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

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
            <button type="button" className="btn primary" disabled={!anyAccepted || busy} onClick={() => void onNextFiles()}>
              {t('import.next')}
            </button>
          </div>
        </>
      )}
      {step === 'accounts' && (
        <StatementAccounts
          proposals={proposals}
          ledgerAccounts={ledgerAccounts}
          onBack={() => setStep('files')}
          onNext={(next) => {
            setChoices(next);
            setStep('preview');
          }}
        />
      )}
      {step === 'preview' && importId.current !== null && (
        <PreviewPlaceholder api={api} importId={importId.current} choices={choices} />
      )}
    </div>
  );
}
