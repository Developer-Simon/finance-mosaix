import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Account, BankAccount, CategoryNode, Depot } from '@mosaix/core';
import type { AccountChoices, ConfirmationCheck, ConfirmationPlan, StatementAccountProposal, StatementPlan } from '@mosaix/core/statements';
import type { DocumentDecisions, DocumentPlan } from '@mosaix/core/documents';
import { AssistantContext, type ImportStep } from '../assistant/AssistantContext';
import type { RowSuggestion } from '../api/assistant';
import type { LedgerApi } from '../api/ledger';
import type { BalancesApi } from '../api/balances';
import type { PortfolioApi } from '../api/portfolio';
import type { DraftBalances, UploadedStatement, StatementsApi } from '../api/statements';
import { errorText, t, type MessageKey } from '../i18n';
import { Icon } from '../shell/icons';
import { Steps } from '../ui/Steps';
import { useScrollTop } from '../ui/useScrollTop';
import type { ScreenId } from '../shell/nav';
import { StatementFiles } from './StatementFiles';
import { StatementAccounts } from './StatementAccounts';
import { StatementReview } from './StatementReview';
import { StatementCommit, type DocumentCommit } from './StatementCommit';
import { DocumentReview } from './DocumentReview';
import { ConfirmationReview } from './ConfirmationReview';
import { initialDrafts, toDecisions, type ConfirmationDrafts } from './confirmationModel';
import type { Decisions } from './rowsModel';
import type { DraftGroup } from './groupsModel';
import { assistantRows, withAssistant } from './assistantRows';
import { documentRowKeys, documentsOpen, initialDocumentChoices, kindOf, sessionIndex, type DocumentChoices, type DocumentProposals } from './documentModel';

const STEPS: readonly MessageKey[] = ['statements.step.files', 'statements.step.accounts', 'statements.step.review', 'statements.step.commit'];
const NO_SUGGESTIONS: ReadonlyMap<string, RowSuggestion> = new Map();
const STEP_INDEX: Record<ImportStep, number> = { files: 0, accounts: 1, preview: 2, commit: 3 };
/** Plan ohne Auszüge: der Ablauf mit nur Einlagebestätigungen zeigt keine Umsätze. */
const NO_STATEMENTS: StatementPlan = { omitted: [], transferCategoryId: null, statements: [] };

/** Reihenfolge der Dateien wie hochgeladen; eine identische Datei erscheint nur einmal. Bestätigungen und Belege gelten nach dem Schlüssel. */
function sameAccepted(a: UploadedStatement, b: UploadedStatement): boolean {
  if (!a.accepted || !b.accepted) return false;
  const kind = kindOf(a);
  if (kind !== kindOf(b)) return false;
  if (kind === 'confirmation') return a.confirmation?.key === b.confirmation?.key;
  if (kind === 'document') return a.document?.key === b.document?.key;
  return a.fileName === b.fileName && JSON.stringify(a.accounts) === JSON.stringify(b.accounts);
}

/** Lädt Vorschau, Kategorien und die Bestätigungen; danach zeigt die Eltern-Komponente die Prüfung. */
function PreviewLoader({ api, ledger, importId, choices, hasStatements, hasConfirmations, onLoaded }: {
  api: StatementsApi;
  ledger: LedgerApi;
  importId: string;
  choices: AccountChoices;
  /** Ohne Auszüge gibt es keine Vorschau beim Server. */
  hasStatements: boolean;
  /** Nur mit Bestätigungen werden sie geladen. */
  hasConfirmations: boolean;
  onLoaded(plan: StatementPlan, categories: CategoryNode[], confirmations: ConfirmationPlan | null): void;
}) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const preview = hasStatements ? api.preview(importId, choices) : Promise.resolve(NO_STATEMENTS);
    const confirmations = hasConfirmations ? api.confirmations(importId) : Promise.resolve(null);
    Promise.all([preview, ledger.categories(), confirmations]).then(
      ([plan, categories, items]) => alive && onLoaded(plan, categories, items),
      (err: unknown) => alive && setError(errorText(err)),
    );
    return () => {
      alive = false;
    };
  }, [api, ledger, importId, choices, hasStatements, hasConfirmations, onLoaded]);

  if (error !== null) return <p className="statement-rejection" role="alert">{error}</p>;
  return <p className="statement-busy" role="status">{t('statements.previewLoading')}</p>;
}

export function StatementImport({ api, ledger, portfolio, balances, onNavigate, initialFiles, onLeave }: {
  api: StatementsApi;
  ledger: LedgerApi;
  /** Depots für die Auswahl bei Broker-Belegen; ohne sie gibt es nur die Vorschläge. */
  portfolio?: PortfolioApi;
  /** Bankkonten für die Zinskonten der Broker-Belege. */
  balances?: BalancesApi;
  onNavigate(screen: ScreenId, month: string): void;
  /** Vom gemeinsamen Einstieg übergebene PDFs: werden sofort geprüft. */
  initialFiles?: File[];
  onLeave?(): void;
}) {
  const [step, setStep] = useState<ImportStep>('files');
  const [files, setFiles] = useState<UploadedStatement[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<StatementAccountProposal[]>([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<Account[]>([]);
  const [choices, setChoices] = useState<AccountChoices>({});
  // Depots und Zinskonten der Broker-Belege; die Wahl gilt ab der Vorschau.
  const [documents, setDocuments] = useState<DocumentProposals | null>(null);
  const [documentChoices, setDocumentChoices] = useState<DocumentChoices>({ depots: {}, interestAccounts: {} });
  const [depotOptions, setDepotOptions] = useState<Depot[]>([]);
  const [bankOptions, setBankOptions] = useState<BankAccount[]>([]);
  // Plan der Broker-Belege: wird bei jeder Änderung neu angefragt; der letzte gültige bleibt bis zur Antwort stehen.
  const [documentPlan, setDocumentPlan] = useState<DocumentPlan | null>(null);
  const [documentDecisions, setDocumentDecisions] = useState<DocumentDecisions>({});
  const [documentBusy, setDocumentBusy] = useState(false);
  // Die letzte Anfrage ist gescheitert: „Weiter“ bleibt zu, bis „Erneut versuchen“ eine Antwort bringt.
  const [documentFailed, setDocumentFailed] = useState<string | null>(null);
  const [documentRetries, setDocumentRetries] = useState(0);
  const [documentFocus, setDocumentFocus] = useState(0);
  const documentSeq = useRef(0);
  // Die Sitzung entsteht mit dem ersten Upload, nicht schon beim Öffnen des Reiters.
  const importId = useRef<string | null>(null);
  const [plan, setPlan] = useState<StatementPlan | null>(null);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [decisions, setDecisions] = useState<Decisions>({});
  const [groups, setGroups] = useState<DraftGroup[]>([]);
  // Vorschläge, die „Einzeln lassen“ ausgeblendet hat.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [confirmationPlan, setConfirmationPlan] = useState<ConfirmationPlan | null>(null);
  const [drafts, setDrafts] = useState<ConfirmationDrafts>({});
  // Ergebnis der Prüfung gilt nur für die Entwürfe, für die sie angefragt wurde.
  const [check, setCheck] = useState<{ drafts: ConfirmationDrafts; result: ConfirmationCheck } | null>(null);
  const checkSeq = useRef(0);
  // Belege haben keine Konten und lösen keine Vorschau beim Server aus.
  const hasStatements = files.some((f) => f.accepted && kindOf(f) === 'statement');
  const hasConfirmations = files.some((f) => f.accepted && kindOf(f) === 'confirmation');
  const confirmed = useMemo(() => toDecisions(drafts), [drafts]);
  const checkResult = check !== null && check.drafts === drafts ? check.result : null;
  // Weiter bleibt zu, solange eine Karte offen ist, die Prüfung läuft oder ein Problem meldet.
  const confirmationsBlocked = hasConfirmations && (
    confirmationPlan === null || confirmed.open > 0 || checkResult === null || checkResult.problems.length > 0
  );
  // Eine laufende Planabfrage sperrt „Weiter“ immer, sonst gingen Verknüpfungen mit, die nie zu sehen waren.
  // Belegs-Vorgänge sperren auch, solange eine Entscheidung offen ist, die Anfrage gescheitert oder noch kein Plan da ist.
  const documentsBlocked = documentBusy || (documents !== null && (documentPlan === null || documentFailed !== null || documentPlan.open.length > 0));
  const onLoaded = useCallback((next: StatementPlan, cats: CategoryNode[], confirmations: ConfirmationPlan | null) => {
    setPlan(next);
    setCategories(cats);
    setConfirmationPlan(confirmations);
    setDrafts(confirmations === null ? {} : initialDrafts(confirmations));
  }, []);

  const assistant = useContext(AssistantContext);
  const suggestions = assistant?.suggestions ?? NO_SUGGESTIONS;
  const setReview = assistant?.setReview;
  const root = useScrollTop<HTMLDivElement>(step);
  const setStepReport = assistant?.setStep;
  const mode = assistant?.rows ?? 'uncategorised';
  const replaceRules = assistant?.replaceRules ?? false;
  const shown = useMemo(
    () => plan && withAssistant(plan, suggestions, categories, replaceRules),
    [plan, suggestions, categories, replaceRules],
  );
  // „Weiter“ friert Vorschläge und die Wahl zu Regeln ein: Was danach eintrifft, wird nicht gebucht.
  const [frozen, setFrozen] = useState({ suggestions: NO_SUGGESTIONS, replaceRules: false });
  const committed = useMemo(
    () => plan && withAssistant(plan, frozen.suggestions, categories, frozen.replaceRules),
    [plan, frozen, categories],
  );

  // Jede Änderung prüft die vollständigen Entscheidungen neu; nur die Antwort der neuesten Prüfung gilt.
  useEffect(() => {
    if (step !== 'preview' || confirmationPlan === null || importId.current === null) return;
    const mine = ++checkSeq.current;
    const current = drafts;
    api.checkConfirmations(importId.current, confirmed.decisions).then(
      (result) => {
        if (mine === checkSeq.current) setCheck({ drafts: current, result });
      },
      (err: unknown) => {
        if (mine === checkSeq.current) setError(errorText(err));
      },
    );
  }, [api, step, confirmationPlan, drafts, confirmed]);

  // Vorgänge der Belege: jede Änderung fragt den Plan neu an, auch ohne Beleg, damit ältere Vorgänge ihre Buchung finden. Nur die Antwort der neuesten Anfrage gilt.
  const documentRows = useMemo(
    () => (shown === null ? [] : documentRowKeys(shown, decisions, groups)),
    [shown, decisions, groups],
  );
  useEffect(() => {
    if (step !== 'preview' || shown === null || importId.current === null) return;
    const mine = ++documentSeq.current;
    setDocumentBusy(true);
    setDocumentFailed(null);
    api.documentPlan(importId.current, {
      accounts: choices,
      depots: documentChoices.depots,
      interestAccounts: documentChoices.interestAccounts,
      decisions: documentDecisions,
      rows: documentRows,
    }).then(
      (next) => {
        if (mine !== documentSeq.current) return;
        setDocumentPlan(next);
        setDocumentBusy(false);
      },
      (err: unknown) => {
        if (mine !== documentSeq.current) return;
        setDocumentBusy(false);
        setDocumentFailed(errorText(err));
      },
    );
  }, [api, step, shown, choices, documentChoices, documentDecisions, documentRows, documentRetries]);

  // Nach gescheiterter Anfrage geht ein Import nur aus Auszügen ohne Verknüpfungen durch; dann zeigt er auch keine Schalter.
  const linksDropped = documents === null && documentFailed !== null;
  // Der Schalter zeigt die eigene Wahl sofort; der Plan kommt erst mit der nächsten Antwort nach.
  const rowLinksShown = useMemo(
    () => (linksDropped ? undefined
      : documentPlan?.rowLinks.map((link) => ({ ...link, linked: documentDecisions.rowLinks?.[link.row] ?? link.linked }))),
    [documentPlan, documentDecisions, linksDropped],
  );
  // Was die Übernahme von den Belegen schickt. Ohne Belege gehen nur die angezeigten Verknüpfungen mit. Wahlen zu
  // Zeilen, die nicht mehr im Plan stehen, bleiben weg; der Server lehnt sie ab.
  const documentCommit: DocumentCommit | undefined = documents !== null || (rowLinksShown?.length ?? 0) > 0
    ? {
      body: {
        depots: documentChoices.depots,
        interestAccounts: documentChoices.interestAccounts,
        decisions: documentDecisions.rowLinks === undefined ? documentDecisions : {
          ...documentDecisions,
          rowLinks: Object.fromEntries(Object.entries(documentDecisions.rowLinks)
            .filter(([row]) => documentPlan?.rowLinks.some((link) => link.row === row))),
        },
        rows: documentRows,
      },
      counts: documents !== null ? (documentPlan?.counts ?? { trades: 0, prices: 0, rates: 0 }) : null,
    }
    : undefined;

  // Meldung und „Erneut versuchen“ bei gescheiterter Anfrage; der letzte gültige Plan bleibt darunter stehen.
  const documentRetry = documentFailed === null ? null : (
    <div className="document-retry">
      <p role="alert">{documentFailed}</p>
      <button type="button" className="btn" onClick={() => setDocumentRetries((n) => n + 1)}>
        {t('statements.documents.retry')}
      </button>
    </div>
  );

  // Knopf „n Entscheidungen offen“: öffnet die erste offene Stelle und setzt den Fokus dorthin.
  const documentOpenButton = documentPlan !== null && documentPlan.open.length > 0 ? (
    <button type="button" className="btn" onClick={() => setDocumentFocus((n) => n + 1)}>
      {t('statements.documents.openCount', { n: documentPlan.open.length })}
    </button>
  ) : null;

  // Meldungen und Belege der Prüfung. Sie stehen über den Umsätzen im selben Bereich wie die Fußleiste.
  const previewExtras = (
    <>
      {error !== null && <p className="statement-rejection" role="alert">{error}</p>}
      {confirmationPlan !== null && (
        <ConfirmationReview plan={confirmationPlan} drafts={drafts} check={checkResult} onChange={setDrafts} />
      )}
      {documents !== null && (documentPlan === null ? (
        documentRetry ?? <p className="statement-busy" role="status">{t('statements.previewLoading')}</p>
      ) : (
        <>
          {documentRetry}
          <DocumentReview
            plan={documentPlan}
            decisions={documentDecisions}
            busy={documentBusy}
            onChange={setDocumentDecisions}
            focusRequest={documentFocus}
          />
        </>
      ))}
    </>
  );

  useEffect(() => setStepReport?.(step), [setStepReport, step]);
  useEffect(() => () => setStepReport?.(null), [setStepReport]);

  const target = useMemo(() => {
    if (step !== 'preview' || shown === null || importId.current === null) return null;
    const { keys, count } = assistantRows(shown, decisions, mode);
    // Ohne passende Zeile geht nur die Nachricht hinaus.
    if (keys.length === 0) return null;
    return { attachment: { importId: importId.current, accounts: choices, keys }, count };
  }, [step, shown, decisions, choices, mode]);
  useEffect(() => setReview?.(target), [setReview, target]);
  useEffect(() => () => setReview?.(null), [setReview]);

  // Jede Vorschau beginnt mit frischem Plan und ohne Entscheidungen.
  function enterPreview(next: AccountChoices) {
    setPlan(null);
    setDecisions({});
    setGroups([]);
    setKept(new Set());
    setConfirmationPlan(null);
    setDrafts({});
    setCheck(null);
    setDocumentPlan(null);
    setDocumentDecisions({});
    setDocumentBusy(false);
    setDocumentFailed(null);
    // Anfragen aus der vorigen Vorschau gelten nicht mehr.
    documentSeq.current += 1;
    setChoices(next);
    setStep('preview');
  }

  // Prüft eine Auswahl beim Server, mit der Wahl und den Entscheidungen von jetzt.
  function checkGroup(keys: string[]) {
    if (importId.current === null) throw new Error('no import');
    return api.group(importId.current, { accounts: choices, decisions, keys });
  }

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
    const file = files[index];
    setError(null);
    try {
      if (file?.confirmation) {
        await api.removeConfirmation(id, file.confirmation.key);
      } else if (file?.document) {
        await api.removeDocument(id, file.document.key);
      } else {
        // Der Index der Sitzung zählt nur angenommene Auszüge, nicht Bestätigungen und Belege.
        await api.removeFile(id, sessionIndex(files, index));
      }
      setFiles((prev) => prev.filter((_, i) => i !== index));
    } catch (err) {
      setError(errorText(err));
    }
  }

  const started = useRef(false);
  useEffect(() => {
    if (initialFiles && initialFiles.length > 0 && !started.current) {
      started.current = true;
      void onAdd(initialFiles);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ersetzt die abgelehnte Zeile durch das Ergebnis der Annahme; Fehler gehen an die Zeile zurück.
  async function onAcceptDraft(index: number, balances: DraftBalances) {
    const id = importId.current;
    const draft = files[index]?.draft;
    if (id === null || !draft) throw new Error('no draft');
    const result = await api.acceptDraft(id, draft.sha256, balances);
    setFiles((prev) => prev.map((f, i) => (i === index ? result : f)));
  }

  const anyAccepted = files.some((f) => f.accepted);

  // Sind alle Konten und Broker-Depots schon bekannt, entfällt der Konten-Schritt.
  async function onNextFiles() {
    const id = importId.current;
    if (id === null) return;
    setError(null);
    setBusy(true);
    try {
      const hasDocuments = files.some((f) => f.accepted && kindOf(f) === 'document');
      const [list, accounts, docs] = await Promise.all([
        api.accounts(id),
        ledger.accounts(),
        hasDocuments ? api.documentAccounts(id) : Promise.resolve(null),
      ]);
      setProposals(list);
      setLedgerAccounts(accounts);
      setDocuments(docs);
      if (docs !== null) setDocumentChoices(initialDocumentChoices(docs));
      const docsOpen = docs !== null && documentsOpen(docs);
      if (docsOpen) {
        const [portfolioOptions, bankList] = await Promise.all([
          portfolio ? portfolio.options() : Promise.resolve({ securities: [], depots: [] }),
          balances ? balances.bankAccounts() : Promise.resolve([]),
        ]);
        setDepotOptions(portfolioOptions.depots);
        setBankOptions(bankList);
      }
      if (list.every((p) => p.settled) && !docsOpen) {
        enterPreview({});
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
    <div className="import-step statements" ref={root}>
      <Steps steps={STEPS} current={STEP_INDEX[step]} />
      {step === 'files' && (
        <>
          <StatementFiles
            files={files}
            busy={busy}
            error={error}
            onAdd={(list) => void onAdd(list)}
            onRemove={(index) => void onRemove(index)}
            onAcceptDraft={onAcceptDraft}
          />
          <div className="statement-actions spread">
            {onLeave && (
              <button type="button" className="btn" onClick={onLeave}>{t('import.hub.cancel')}</button>
            )}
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
          documents={documents === null ? undefined : {
            proposals: documents,
            depots: depotOptions,
            bankAccounts: bankOptions,
            choices: documentChoices,
            onChange: setDocumentChoices,
          }}
          onBack={() => setStep('files')}
          onNext={(next) => enterPreview(next)}
        />
      )}
      {step === 'preview' && importId.current !== null && (shown === null ? (
        <PreviewLoader
          api={api}
          ledger={ledger}
          importId={importId.current}
          choices={choices}
          hasStatements={hasStatements}
          hasConfirmations={hasConfirmations}
          onLoaded={onLoaded}
        />
      ) : (
        <>
          {hasStatements ? (
            <StatementReview
              plan={shown}
              decisions={decisions}
              categories={categories}
              groups={groups}
              onGroups={setGroups}
              kept={kept}
              onKeep={(id) => setKept((prev) => new Set([...prev, id]))}
              checkGroup={checkGroup}
              mode={mode}
              onChange={setDecisions}
              blocked={confirmationsBlocked || documentsBlocked}
              before={previewExtras}
              extra={documentOpenButton}
              links={rowLinksShown}
              onLink={(row, linked) => setDocumentDecisions((prev) => ({ ...prev, rowLinks: { ...prev.rowLinks, [row]: linked } }))}
              onBack={() => setStep('files')}
              onNext={() => {
                setFrozen({ suggestions, replaceRules });
                setStep('commit');
              }}
              onAsk={assistant?.ask}
            />
          ) : (
            <>
              {previewExtras}
              <footer className="review-foot">
                <button type="button" className="btn review-back" onClick={() => setStep('files')}>{t('import.back')}</button>
                {documentOpenButton}
                <button
                  type="button"
                  className="btn primary with-icon"
                  disabled={confirmationsBlocked || documentsBlocked}
                  onClick={() => {
                    setFrozen({ suggestions, replaceRules });
                    setStep('commit');
                  }}
                >
                  {t('import.next')}<Icon name="chevron" />
                </button>
              </footer>
            </>
          )}
        </>
      ))}
      {step === 'commit' && importId.current !== null && committed !== null && (
        <StatementCommit
          api={api}
          importId={importId.current}
          fileNames={files.filter((file) => file.accepted).map((file) => file.fileName)}
          plan={committed}
          decisions={decisions}
          groups={groups}
          accounts={choices}
          confirmations={hasConfirmations ? confirmed.decisions : undefined}
          documents={documentCommit}
          onBack={() => setStep('preview')}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}
