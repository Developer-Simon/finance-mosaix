import { useEffect, useMemo, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { ImportSession, ImportsApi, PreviewBody, SheetDiff } from '../api/imports';
import type { LedgerApi } from '../api/ledger';
import { errorText, t, useLocale, type MessageKey } from '../i18n';
import { FileStep } from './FileStep';
import {
  accountRows, accountTarget, columnTarget, parseMonthInput, sheetChoice, MappingStep, type AccountRow, type Mapping,
} from './MappingStep';

type Step = 'file' | 'sheets' | 'review';

const STEPS: readonly MessageKey[] = ['import.step.file', 'import.step.sheets', 'import.step.review', 'import.step.commit'];
const STEP_INDEX: Record<Step, number> = { file: 0, sheets: 1, review: 2 };

const EMPTY_MAPPING: Mapping = { sheets: {}, columns: {}, accounts: {} };

/** Anfrage für die Vorschau aus der Sitzung und der aktuellen Zuordnung. */
function previewBody(session: ImportSession, mapping: Mapping, rows: AccountRow[]): PreviewBody {
  return {
    sheets: session.sheets
      .filter((sheet) => sheetChoice(mapping, sheet).selected)
      .map((sheet) => ({ name: sheet.name, month: parseMonthInput(sheetChoice(mapping, sheet).month) ?? '' })),
    columns: Object.fromEntries(session.columns.map((column) => [column.label, columnTarget(mapping, column)])),
    accounts: Object.fromEntries(rows.map((row) => [row.key, accountTarget(mapping, row)])),
  };
}

export function ImportScreen({ api, ledger, bookId }: { api: ImportsApi; ledger: LedgerApi; bookId: string }) {
  useLocale();
  const [step, setStep] = useState<Step>('file');
  const [session, setSession] = useState<ImportSession | null>(null);
  const [mapping, setMapping] = useState<Mapping>(EMPTY_MAPPING);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setDiffs] = useState<SheetDiff[] | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([ledger.categories(), ledger.accounts()]).then(
      ([cats, accs]) => {
        if (alive) {
          setCategories(cats);
          setAccounts(accs);
        }
      },
      (err: unknown) => {
        if (alive) setError(errorText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [ledger]);

  const rows = useMemo(() => (session ? accountRows(session.accounts, accounts) : []), [session, accounts]);

  function onUploaded(next: ImportSession) {
    setSession(next);
    setMapping(EMPTY_MAPPING);
    setDiffs(null);
    setError(null);
    setStep('sheets');
  }

  async function onNext() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.preview(session.importId, previewBody(session, mapping, rows));
      setDiffs(result.sheets);
      setStep('review');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="import">
      <ol className="steps">
        {STEPS.map((key, index) => (
          <li key={key}>
            <span className={index === STEP_INDEX[step] ? 'on' : undefined}>{index + 1} {t(key)}</span>
          </li>
        ))}
      </ol>

      {step === 'file' && <FileStep api={api} bookId={bookId} onUploaded={onUploaded} />}
      {step === 'sheets' && session && (
        <MappingStep
          session={session}
          mapping={mapping}
          onMapping={setMapping}
          categories={categories}
          accounts={accounts}
          accountRows={rows}
          busy={busy}
          error={error}
          onBack={() => setStep('file')}
          onNext={() => void onNext()}
        />
      )}
      {step === 'review' && <p className="import-placeholder">{t('import.review.placeholder')}</p>}
    </div>
  );
}
