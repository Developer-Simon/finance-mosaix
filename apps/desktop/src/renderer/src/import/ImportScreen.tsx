import { useEffect, useMemo, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { RowAction, ImportSession, ImportsApi, CommitBody, PreviewBody, SheetDiff } from '../api/imports';
import type { LedgerApi } from '../api/ledger';
import { errorText, t, useLocale, type MessageKey } from '../i18n';
import { FileStep } from './FileStep';
import {
  accountRows, accountTarget, bookingOptions, columnTarget, parseMonthInput, sheetChoice, termsDefaults, MappingStep, type AccountRow, type Mapping,
} from './MappingStep';
import { resolveBankTargets } from './BankTargets';
import { depositTargetOf } from './DepositTargets';
import { positionTargetOf } from './PositionTargets';
import { termsOf } from './depositTerms';
import { CommitStep } from './CommitStep';
import { ReviewStep } from './ReviewStep';
import { Steps } from '../ui/Steps';
import { useScrollTop } from '../ui/useScrollTop';
import type { ScreenId } from '../shell/nav';

type Step = 'file' | 'sheets' | 'review' | 'commit';

const STEPS: readonly MessageKey[] = ['import.step.file', 'import.step.sheets', 'import.step.review', 'import.step.commit'];
const STEP_INDEX: Record<Step, number> = { file: 0, sheets: 1, review: 2, commit: 3 };

type DepositKind = NonNullable<CommitBody['depositKinds']>[string];

const EMPTY_MAPPING: Mapping = { sheets: {}, columns: {}, accounts: {}, bankAccounts: {}, deposits: {}, positions: {}, terms: {} };

/** Vorbelegte Entscheidungen: jede Buchung und jeder Kontostand mit Standardaktion; Konflikte bleiben offen. */
function defaultDecisions(diffs: SheetDiff[]): Record<string, RowAction> {
  const out: Record<string, RowAction> = {};
  for (const diff of diffs) {
    for (const row of [...diff.rows, ...diff.balances, ...diff.deposits]) {
      if (row.defaultAction !== null) out[row.key] = row.defaultAction;
    }
  }
  return out;
}

/** Depot-Ziele fürs Übernehmen; ohne Excel-Depot fehlt das Feld ganz. Die Vorschau bekommt sie nie. */
function positionsBody(session: ImportSession, mapping: Mapping): Pick<CommitBody, 'positions'> {
  if (session.positions.length === 0) return {};
  return { positions: Object.fromEntries(session.positions.map((p) => [p.key, positionTargetOf(p, mapping.positions)])) };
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
    deposits: Object.fromEntries(session.deposits.map((p) => {
      const target = depositTargetOf(p, mapping.deposits);
      if (!('create' in target)) return [p.name, target];
      const terms = termsOf(mapping.terms[p.name], termsDefaults(session, mapping, p));
      return [p.name, terms === null || terms === 'invalid' ? target : { create: { ...target.create, terms } }];
    })),
  };
}

export function ImportScreen({ api, ledger, bookId, onNavigate, initialFile, onLeave }: {
  api: ImportsApi;
  ledger: LedgerApi;
  bookId: string;
  onNavigate(screen: ScreenId, month: string): void;
  /** Vom gemeinsamen Einstieg übergebene Datei. */
  initialFile?: File;
  /** Zurück zum gemeinsamen Einstieg statt zum eigenen Dateischritt. */
  onLeave?(): void;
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
  const [decisions, setDecisions] = useState<Record<string, RowAction>>({});
  const [depositKinds, setDepositKinds] = useState<Record<string, DepositKind>>({});
  const [assignments, setAssignments] = useState<Record<string, number>>({});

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

  const root = useScrollTop<HTMLDivElement>(step);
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
      setDepositKinds({});
      setAssignments({});
      setStep('review');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function onAnotherFile() {
    if (onLeave) return onLeave();
    setSession(null);
    setMapping(EMPTY_MAPPING);
    setDiffs(null);
    setDecisions({});
    setError(null);
    setStep('file');
  }

  function onDecide(key: string, action: RowAction) {
    setDecisions((prev) => ({ ...prev, [key]: action }));
  }

  function onDecideMany(many: Record<string, RowAction>) {
    setDecisions((prev) => ({ ...prev, ...many }));
  }

  return (
    <div className="import" ref={root}>
      <Steps steps={STEPS} current={STEP_INDEX[step]} />

      {step === 'file' && <FileStep api={api} bookId={bookId} onUploaded={onUploaded} initialFile={initialFile} />}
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
          onBack={() => (onLeave ? onLeave() : setStep('file'))}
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
          kinds={depositKinds}
          onKind={(key, kind) => setDepositKinds((prev) => ({ ...prev, [key]: kind }))}
          assignments={assignments}
          onAssign={(key, depositId) => setAssignments((prev) => ({ ...prev, [key]: depositId }))}
          onNext={() => setStep('commit')}
        />
      )}
      {step === 'commit' && session && diffs && (
        <CommitStep
          api={api}
          session={session}
          body={{ ...previewBody(session, mapping, rows, accounts), ...positionsBody(session, mapping), decisions, depositKinds, depositAssignments: assignments }}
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
