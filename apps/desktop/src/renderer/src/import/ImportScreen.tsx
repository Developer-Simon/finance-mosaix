import { useEffect, useMemo, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { DiffAction, ImportSession, ImportsApi, PreviewBody, SheetDiff } from '../api/imports';
import type { LedgerApi } from '../api/ledger';
import { errorText, t, useLocale, type MessageKey } from '../i18n';
import { FileStep } from './FileStep';
import {
  accountRows, accountTarget, bookingOptions, columnTarget, parseMonthInput, sheetChoice, MappingStep, type AccountRow, type Mapping,
} from './MappingStep';
import { resolveBankTargets } from './BankTargets';
import { CommitStep } from './CommitStep';
import { ReviewStep } from './ReviewStep';
import { Icon } from '../shell/icons';
import type { ScreenId } from '../shell/nav';
import type { AnonymizeBridge } from '../anonymize/AnonymizeDialog';

type Step = 'file' | 'sheets' | 'review' | 'commit';

const STEPS: readonly MessageKey[] = ['import.step.file', 'import.step.sheets', 'import.step.review', 'import.step.commit'];
const STEP_INDEX: Record<Step, number> = { file: 0, sheets: 1, review: 2, commit: 3 };

const EMPTY_MAPPING: Mapping = { sheets: {}, columns: {}, accounts: {}, bankAccounts: {} };

/** Vorbelegte Entscheidungen: jede Buchung und jeder Kontostand mit Standardaktion; Konflikte bleiben offen. */
function defaultDecisions(diffs: SheetDiff[]): Record<string, DiffAction> {
  const out: Record<string, DiffAction> = {};
  for (const diff of diffs) {
    for (const row of [...diff.rows, ...diff.balances]) {
      if (row.defaultAction !== null) out[row.key] = row.defaultAction;
    }
  }
  return out;
}

/** Anfrage für die Vorschau aus der Sitzung und der aktuellen Zuordnung. */
function previewBody(session: ImportSession, mapping: Mapping, rows: AccountRow[], accounts: Account[]): PreviewBody {
  return {
    sheets: session.sheets
      .filter((sheet) => sheetChoice(mapping, sheet).selected)
      .map((sheet) => ({ name: sheet.name, month: parseMonthInput(sheetChoice(mapping, sheet).month) ?? '' })),
    columns: Object.fromEntries(session.columns.map((column) => [column.label, columnTarget(mapping, column)])),
    accounts: Object.fromEntries(rows.map((row) => [row.key, accountTarget(mapping, row)])),
    bankAccounts: resolveBankTargets(session.bankAccounts, mapping.bankAccounts, bookingOptions(accounts, rows, mapping)),
  };
}

export function ImportScreen({ api, ledger, bookId, onNavigate, anonymizeBridge }: {
  api: ImportsApi;
  ledger: LedgerApi;
  bookId: string;
  onNavigate(screen: ScreenId, month: string): void;
  anonymizeBridge?: AnonymizeBridge;
}) {
  useLocale();
  const [step, setStep] = useState<Step>('file');
  const [session, setSession] = useState<ImportSession | null>(null);
  const [mapping, setMapping] = useState<Mapping>(EMPTY_MAPPING);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<SheetDiff[] | null>(null);
  const [decisions, setDecisions] = useState<Record<string, DiffAction>>({});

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
      const result = await api.preview(session.importId, previewBody(session, mapping, rows, accounts));
      setDiffs(result.sheets);
      setDecisions(defaultDecisions(result.sheets));
      setStep('review');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function onAnotherFile() {
    setSession(null);
    setMapping(EMPTY_MAPPING);
    setDiffs(null);
    setDecisions({});
    setError(null);
    setStep('file');
  }

  function onDecide(key: string, action: DiffAction) {
    setDecisions((prev) => ({ ...prev, [key]: action }));
  }

  function onDecideMany(many: Record<string, DiffAction>) {
    setDecisions((prev) => ({ ...prev, ...many }));
  }

  return (
    <div className="import">
      <ol className="steps">
        {STEPS.map((key, index) => (
          <li key={key}>
            <span
              className={index === STEP_INDEX[step] ? 'on' : index < STEP_INDEX[step] ? 'done' : undefined}
              aria-current={index === STEP_INDEX[step] ? 'step' : undefined}
            >
              <b aria-hidden="true">{index < STEP_INDEX[step] ? <Icon name="check" /> : index + 1}</b>
              {t(key)}
            </span>
          </li>
        ))}
      </ol>

      {step === 'file' && <FileStep api={api} bookId={bookId} onUploaded={onUploaded} anonymizeBridge={anonymizeBridge} />}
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
      {step === 'review' && diffs && (
        <ReviewStep
          diffs={diffs}
          lookups={{ categories, accounts }}
          decisions={decisions}
          onDecide={onDecide}
          onDecideMany={onDecideMany}
          onNext={() => setStep('commit')}
        />
      )}
      {step === 'commit' && session && diffs && (
        <CommitStep
          api={api}
          session={session}
          body={{ ...previewBody(session, mapping, rows, accounts), decisions }}
          diffs={diffs}
          decisions={decisions}
          bookId={bookId}
          onNavigate={onNavigate}
          onAnother={onAnotherFile}
        />
      )}
    </div>
  );
}
