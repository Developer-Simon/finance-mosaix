import { useEffect, useMemo, useRef, useState } from 'react';
import type { Account, CategoryNode } from '@mosaix/core';
import type { RowAction, ImportSession, ImportsApi, CommitBody, PortfolioAction, PortfolioReview, PreviewBody, SheetDiff, SplitPart } from '../api/imports';
import type { LedgerApi } from '../api/ledger';
import { errorText, t, useLocale, type MessageKey } from '../i18n';
import { keptDecisions } from './bulk';
import { resilientImports } from './resilient';
import { FileStep } from './FileStep';
import {
  accountRows, accountTarget, bookingOptions, columnTarget, parseMonthInput, sheetChoice, termsDefaults, MappingStep, type AccountRow, type Mapping,
} from './MappingStep';
import { resolveBankTargets } from './BankTargets';
import { depositTargetOf } from './DepositTargets';
import { positionTargetOf } from './PositionTargets';
import { termsOf } from './depositTerms';
import { CommitStep } from './CommitStep';
import { PortfolioStep } from './PortfolioStep';
import { ReviewStep } from './ReviewStep';
import { Steps } from '../ui/Steps';
import { useScrollTop } from '../ui/useScrollTop';
import type { ScreenId } from '../shell/nav';

type Step = 'file' | 'sheets' | 'review' | 'portfolio' | 'commit';

const STEPS: readonly MessageKey[] = ['import.step.file', 'import.step.sheets', 'import.step.review', 'import.step.commit'];
/** Mit Excel-Depot steht „Depot“ zwischen Abgleich und Übernehmen. */
const STEPS_WITH_PORTFOLIO: readonly MessageKey[] = [
  'import.step.file', 'import.step.sheets', 'import.step.review', 'import.step.portfolio', 'import.step.commit',
];
// Übernehmen ist immer der letzte Schritt; sein Index richtet sich nach der Schrittleiste.
const STEP_INDEX: Record<Step, number> = { file: 0, sheets: 1, review: 2, portfolio: 3, commit: 3 };

type DepositKind = NonNullable<CommitBody['depositKinds']>[string];

const EMPTY_MAPPING: Mapping = { sheets: {}, columns: {}, accounts: {}, bankAccounts: {}, deposits: {}, positions: {}, terms: {} };

/**
 * Depot-Ziele und Depot-Entscheidungen für die Depot-Prüfung und das Übernehmen; ohne Excel-Depot fehlen beide Felder.
 * Die Vorschau bekommt sie nie: /preview lehnt sie mit 400 ab.
 */
function positionsBody(
  session: ImportSession,
  mapping: Mapping,
  portfolioDecisions: Record<string, PortfolioAction>,
): Pick<CommitBody, 'positions' | 'portfolioDecisions'> {
  if (session.positions.length === 0) return {};
  return {
    positions: Object.fromEntries(session.positions.map((p) => [p.key, positionTargetOf(p, mapping.positions)])),
    portfolioDecisions,
  };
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
  // Teile aufgeteilter neuer Excel-Zeilen, Zeilenschlüssel → Teile.
  const [splits, setSplits] = useState<Record<string, SplitPart[]>>({});
  const [depositKinds, setDepositKinds] = useState<Record<string, DepositKind>>({});
  const [assignments, setAssignments] = useState<Record<string, number>>({});
  const [portfolio, setPortfolio] = useState<PortfolioReview | null>(null);
  const [portfolioDecisions, setPortfolioDecisions] = useState<Record<string, PortfolioAction>>({});
  // Nummer der letzten Depot-Anfrage: Antworten älterer Anfragen werden verworfen.
  const portfolioSeq = useRef(0);
  const file = useRef<File | null>(null);
  // Ist die Sitzung weg, lädt `live` die Datei neu; die Entscheidungen bleiben in diesem Bildschirm.
  const live = useMemo(() => resilientImports(api, () => file.current), [api]);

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
  const hasPortfolio = (session?.positions.length ?? 0) > 0;
  const steps = hasPortfolio ? STEPS_WITH_PORTFOLIO : STEPS;

  /** Depot-Abgleich verwerfen; eine laufende Anfrage darf danach nichts mehr setzen. */
  function dropPortfolio() {
    portfolioSeq.current++;
    setPortfolio(null);
    setBusy(false);
  }

  /** Alle Entscheidungen verwerfen: neue Datei. */
  function resetChoices() {
    dropPortfolio();
    setPortfolioDecisions({});
    setDecisions({});
    setSplits({});
    setDepositKinds({});
    setAssignments({});
  }

  /** Vollständige Anfrage aus der Sitzung, der Zuordnung und den Entscheidungen; für Depot-Prüfung und Übernehmen. */
  function bodyOf(current: ImportSession, depot: Record<string, PortfolioAction>): CommitBody {
    return {
      ...previewBody(current, mapping, rows, accounts),
      ...positionsBody(current, mapping, depot),
      decisions,
      // Der Server wertet Teile nur bei der Aktion „Hinzufügen“ aus; andere Zeilen schicken keine Teile mit.
      splits: Object.fromEntries(Object.entries(splits).filter(([key]) => (decisions[key] ?? 'add') === 'add')),
      depositKinds,
      depositAssignments: assignments,
    };
  }

  /** Rechnet den Depot-Abgleich neu. Nur die Antwort auf die letzte Anfrage bleibt stehen. */
  async function fetchPortfolio(current: ImportSession, depot: Record<string, PortfolioAction>) {
    const seq = ++portfolioSeq.current;
    setBusy(true);
    setError(null);
    try {
      const review = await live.portfolio(current.importId, bodyOf(current, depot));
      if (seq === portfolioSeq.current) setPortfolio(review);
    } catch (err) {
      if (seq === portfolioSeq.current) setError(errorText(err));
    } finally {
      if (seq === portfolioSeq.current) setBusy(false);
    }
  }

  function onUploaded(next: ImportSession, uploaded: File) {
    file.current = uploaded;
    setSession(next);
    setMapping(EMPTY_MAPPING);
    setDiffs(null);
    setError(null);
    resetChoices();
    setStep('sheets');
  }

  async function onNext() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const result = await live.preview(session.importId, previewBody(session, mapping, rows, accounts));
      setDiffs(result.sheets);
      setDecisions((prev) => keptDecisions(result.sheets, prev));
      dropPortfolio();
      setStep('review');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  /** „Weiter“ im Abgleich: mit Excel-Depot zuerst die Depot-Prüfung, die sofort rechnet. */
  function onReviewNext() {
    if (!session) return;
    if (!hasPortfolio) {
      setStep('commit');
      return;
    }
    setStep('portfolio');
    void fetchPortfolio(session, portfolioDecisions);
  }

  function onPortfolioDecide(key: string, action: PortfolioAction) {
    onPortfolioDecideMany({ [key]: action });
  }

  function onPortfolioDecideMany(many: Record<string, PortfolioAction>) {
    if (!session) return;
    const next = { ...portfolioDecisions, ...many };
    setPortfolioDecisions(next);
    void fetchPortfolio(session, next);
  }

  function onAnotherFile() {
    if (onLeave) return onLeave();
    setSession(null);
    setMapping(EMPTY_MAPPING);
    setDiffs(null);
    setError(null);
    file.current = null;
    resetChoices();
    setStep('file');
  }

  function onDecide(key: string, action: RowAction) {
    setDecisions((prev) => ({ ...prev, [key]: action }));
  }

  function onDecideMany(many: Record<string, RowAction>) {
    setDecisions((prev) => ({ ...prev, ...many }));
  }

  function onSplit(key: string, parts: SplitPart[] | undefined) {
    setSplits((prev) => {
      const next = { ...prev };
      if (parts === undefined) delete next[key];
      else next[key] = parts;
      return next;
    });
  }

  return (
    <div className="import" ref={root}>
      <Steps steps={steps} current={step === 'commit' ? steps.length - 1 : STEP_INDEX[step]} />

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
          splits={splits}
          onSplit={onSplit}
          kinds={depositKinds}
          onKind={(key, kind) => setDepositKinds((prev) => ({ ...prev, [key]: kind }))}
          assignments={assignments}
          onAssign={(key, depositId) => setAssignments((prev) => ({ ...prev, [key]: depositId }))}
          onBack={() => setStep('sheets')}
          onNext={onReviewNext}
        />
      )}
      {step === 'portfolio' && portfolio && (
        <PortfolioStep
          review={portfolio}
          decisions={portfolioDecisions}
          busy={busy}
          error={error}
          onDecide={onPortfolioDecide}
          onDecideMany={onPortfolioDecideMany}
          onBack={() => setStep('review')}
          onNext={() => setStep('commit')}
        />
      )}
      {step === 'portfolio' && !portfolio && (
        <div className="import-actions">
          {error && <p className="import-error" role="alert">{error}</p>}
          <button type="button" className="btn" onClick={() => setStep('review')}>{t('import.back')}</button>
        </div>
      )}
      {step === 'commit' && session && diffs && (
        <CommitStep
          api={live}
          onBack={() => setStep(hasPortfolio ? 'portfolio' : 'review')}
          session={session}
          body={bodyOf(session, portfolioDecisions)}
          diffs={diffs}
          decisions={decisions}
          portfolio={hasPortfolio ? portfolio : null}
          bookId={bookId}
          onNavigate={onNavigate}
          onAnother={onAnotherFile}
        />
      )}
    </div>
  );
}
