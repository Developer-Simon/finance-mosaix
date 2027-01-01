import { createContext, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { LedgerApi } from '../api/ledger';
import type { BalanceFix } from '@mosaix/core/assistant';
import type { BalanceSubject, FixEntry } from '../api/assistant';
import type { ReportsApi } from '../api/reports';
import type { Api } from '../api/client';
import { shortcutFor, shiftMonth, currentMonth, isTextInput } from '../ledger/shortcuts';
import { t, useLocale } from '../i18n';
import { Placeholder } from '../screens/Placeholder';
import { LedgerScreen, type LedgerJump } from '../ledger/LedgerScreen';
import { CategoriesScreen } from '../categories/CategoriesScreen';
import { ImportHub } from '../import/ImportHub';
import { OverviewScreen } from '../reports/OverviewScreen';
import { TrendScreen } from '../reports/TrendScreen';
import { FlowScreen } from '../reports/FlowScreen';
import { WealthScreen } from '../reports/WealthScreen';
import type { WealthKind } from '../reports/wealthModel';
import { ExportScreen } from '../export/ExportScreen';
import { BalancesScreen, monthLabel } from '../balances/BalancesScreen';
import { DepositsScreen } from '../deposits/DepositsScreen';
import { PortfolioScreen } from '../portfolio/PortfolioScreen';
import { useDue, useMissingPrices } from '../deposits/useDue';
import { MonthPicker } from './MonthPicker';
import { SettingsModal } from './SettingsModal';
import { Sidebar } from './Sidebar';
import { NAV, type ScreenId } from './nav';
import { AssistantPanel, type ReviewTarget } from '../assistant/AssistantPanel';
import { AssistantContext, type AssistantLink, type ImportStep } from '../assistant/AssistantContext';
import { useAssistant } from '../assistant/useAssistant';
import { useAssistantShown } from '../assistant/visibility';
import { useAssistantWidth } from '../assistant/width';
import { counted } from '../assistant/fields';
import { Icon } from './icons';

/** Erst auf der Exportseite wird die Export-API erzeugt; so bleiben Shells ohne Export-API lauffähig. */
function ExportPage({ api, bookId }: { api: Api; bookId: string }) {
  const exportsApi = useMemo(() => api.exports(bookId), [api, bookId]);
  return <ExportScreen api={exportsApi} save={(name, data) => window.mosaix.saveFile(name, data)} />;
}

/** Erst auf der Kontostandsseite wird die Kontostand-API erzeugt; so bleiben Shells ohne sie lauffähig. */
function BalancesPage({ api, bookId, month, ledger, registerActions, onOpenLedger, onOpenImport }: {
  api: Api;
  bookId: string;
  month: string;
  ledger: LedgerApi;
  registerActions(actions: LedgerActions | null): void;
  onOpenLedger(): void;
  onOpenImport(): void;
}) {
  const balancesApi = useMemo(() => api.balances(bookId), [api, bookId]);
  return (
    <BalancesScreen
      bookId={bookId}
      api={balancesApi}
      ledger={ledger}
      month={month}
      registerActions={registerActions}
      onOpenLedger={onOpenLedger}
      onOpenImport={onOpenImport}
    />
  );
}

/** Erst auf der Festgeldseite werden die Festgeld- und Kontostand-APIs erzeugt; so bleiben Shells ohne sie lauffähig. */
function DepositsPage({ api, bookId, month, ledger, registerActions, onOpenImport, onChanged }: {
  api: Api;
  bookId: string;
  month: string;
  ledger: LedgerApi;
  registerActions(actions: LedgerActions | null): void;
  onOpenImport(): void;
  onChanged(): void;
}) {
  const depositsApi = useMemo(() => api.deposits(bookId), [api, bookId]);
  const balancesApi = useMemo(() => api.balances(bookId), [api, bookId]);
  return (
    <DepositsScreen
      bookId={bookId}
      api={depositsApi}
      ledger={ledger}
      balances={balancesApi}
      month={month}
      registerActions={registerActions}
      onOpenImport={onOpenImport}
      onChanged={onChanged}
    />
  );
}

/** Erst auf der Depot-Seite wird die Portfolio-API erzeugt; so bleiben Shells ohne sie lauffähig. */
function PortfolioPage({ api, bookId, month, setMonth, ledger, registerActions, onOpenImport, onChanged }: {
  api: Api;
  bookId: string;
  month: string;
  setMonth(month: string): void;
  ledger: LedgerApi;
  registerActions(actions: LedgerActions | null): void;
  onOpenImport(): void;
  onChanged(): void;
}) {
  const portfolioApi = useMemo(() => api.portfolio(bookId), [api, bookId]);
  const balancesApi = useMemo(() => api.balances(bookId), [api, bookId]);
  return (
    <PortfolioScreen
      api={portfolioApi}
      ledger={ledger}
      balances={balancesApi}
      month={month}
      setMonth={setMonth}
      registerActions={registerActions}
      onOpenImport={onOpenImport}
      onChanged={onChanged}
    />
  );
}

export interface LedgerActions { undo(): void; redo(): void }

export interface ShellContextValue {
  bookId: string;
  api: LedgerApi;
  reports: ReportsApi;
  month: string;
  setMonth(month: string): void;
  registerActions(actions: LedgerActions | null): void;
}

export const ShellContext = createContext<ShellContextValue | null>(null);

type Props = {
  bookName: string;
  bookId: string;
  bookEncrypted: boolean;
  api: Api;
  bookSwitcher: ReactNode;
};

const MONTH_SCREENS: ReadonlySet<ScreenId> = new Set(['overview', 'ledger', 'balances', 'deposits', 'portfolio', 'trend', 'wealth', 'flow']);


// Die Buchungsseite wechselt den Monat nicht selbst; ihre Meldung „Buchung nach … verschoben“ reicht.
const keepMonth = (): void => {};

export function AppShell({ bookName, bookId, bookEncrypted, api, bookSwitcher }: Props) {
  useLocale();
  const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.userAgent ?? '');
  const [active, setActive] = useState<ScreenId>('overview');
  // Verlauf und Vermögen teilen die Wahl Balken/Linien.
  const [wealthKind, setWealthKind] = useState<WealthKind>('bars');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [month, setMonth] = useState(() => currentMonth());
  const actions = useRef<LedgerActions | null>(null);
  const registerActions = useCallback((a: LedgerActions | null) => {
    actions.current = a;
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const { due, refresh: refreshDue } = useDue(api, bookId, active);
  const { missing, refresh: refreshMissing } = useMissingPrices(api, bookId, active);
  // Ein Punkt je Menüpunkt, der etwas zu sagen hat.
  const dots = new Map<ScreenId, string>([
    ...(due ? [['deposits', t('deposits.dueDot')] as const] : []),
    ...(missing ? [['portfolio', t('portfolio.missingDot')] as const] : []),
  ]);

  // Assistent: Text, offene Fläche und Prüfungsbezug liegen hier, damit sie Bildschirmwechsel überleben.
  const assistant = useAssistant(api, bookId);
  const assistantWidth = useAssistantWidth();
  const [assistantShown, setAssistantShown] = useAssistantShown();
  const [assistantMounted, setAssistantMounted] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantInstant, setAssistantInstant] = useState(false);
  const [assistantText, setAssistantText] = useState('');
  const [review, setReview] = useState<ReviewTarget | null>(null);
  const [balance, setBalance] = useState<BalanceSubject | null>(null);
  // Sprung zur Buchung einer Karte; die Zählung hält jeden Sprung eindeutig, auch nach dem Zurücksetzen.
  const [jump, setJump] = useState<LedgerJump | null>(null);
  const jumpSeq = useRef(0);
  const clearJump = useCallback(() => setJump(null), []);
  // Kein Zurücksetzen beim Buchwechsel: Der Import meldet Wechsel und Aushängen selbst.
  const [importStep, setImportStep] = useState<ImportStep | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const startAssistant = assistant.start;
  // Ein Buchwechsel leert Text und Prüfungsbezug schon beim ersten Rendern des neuen Buchs.
  const [textBook, setTextBook] = useState(bookId);
  if (textBook !== bookId) {
    setTextBook(bookId);
    setAssistantText('');
    setReview(null);
    setBalance(null);
    setJump(null);
  }
  const openAssistant = useCallback((byKey: boolean) => {
    setAssistantMounted(true);
    setAssistantInstant(byKey);
    setAssistantOpen(true);
    startAssistant();
  }, [startAssistant]);
  const closeAssistant = useCallback(() => {
    setAssistantOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }, []);
  // Ausblenden schaltet den Assistenten aus. Scheitert das, bleibt er sichtbar, damit kein Agent unbemerkt verbunden ist.
  const disableAssistant = assistant.setEnabled;
  const showAssistant = useCallback((shown: boolean) => {
    if (shown) {
      setAssistantShown(true);
      return;
    }
    void disableAssistant(false).then((done) => {
      if (!done) return;
      setAssistantShown(false);
      setAssistantMounted(false);
      setAssistantOpen(false);
    });
  }, [disableAssistant, setAssistantShown]);
  const suggestions = useMemo(
    () => new Map((assistant.view?.suggestions ?? []).map(({ key, ...suggestion }) => [key, suggestion] as const)),
    [assistant.view],
  );
  // Füllt nur ein leeres Feld vor; gesendet wird nie.
  const rows = assistant.scope?.rows ?? 'uncategorised';
  const ask = useCallback((count: number, byKey: boolean) => {
    openAssistant(byKey);
    const prompt = rows === 'all' ? 'assistant.promptAll' : 'assistant.prompt';
    setAssistantText((text) => (text.trim() === '' ? counted(prompt, count) : text));
  }, [openAssistant, rows]);
  // Füllt nur ein leeres Feld vor und setzt den Differenzfall; gesendet wird nie.
  const askBalance = useCallback((subject: BalanceSubject, byKey: boolean) => {
    openAssistant(byKey);
    setBalance(subject);
    const text = t('assistant.balance.prompt', { month: monthLabel(subject.month) });
    setAssistantText((current) => (current.trim() === '' ? text : current));
  }, [openAssistant]);
  // Jeder Schritt des Auszugs-Imports entfernt den Differenzfall.
  useEffect(() => {
    if (importStep !== null) setBalance(null);
  }, [importStep]);
  const replaceRules = assistant.scope?.replaceRules ?? false;
  const link = useMemo<AssistantLink>(
    () => ({
      suggestions, rows, replaceRules, setStep: setImportStep, setReview,
      ask: assistantShown ? ask : undefined,
      askBalance: assistantShown ? askBalance : undefined,
    }),
    [suggestions, rows, replaceRules, ask, askBalance, assistantShown],
  );

  // Karte „Buchung anzeigen“ oder „zusammenführen“: erst neu laden, veraltete Karten führen nirgends hin.
  const refreshAssistant = assistant.refresh;
  const openFix = useCallback(async (_fix: BalanceFix, id: string) => {
    const view = await refreshAssistant();
    const entry = view?.entries.find((e): e is FixEntry => e.type === 'fix' && e.id === id);
    if (entry === undefined || entry.stale) return;
    const [first, second] = entry.fix.bookings;
    if (first === undefined) return;
    setMonth(first.date.slice(0, 7));
    setActive('ledger');
    const merge = entry.fix.kind === 'duplicate' && entry.fix.block === null && second !== undefined;
    jumpSeq.current += 1;
    const n = jumpSeq.current;
    setJump(merge ? { n, kind: 'merge', ids: [first.id, second.id] } : { n, kind: 'show', id: first.id });
  }, [refreshAssistant]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Solange ein Dialog offen ist, gehören Kürzel ihm; auch bei Fokus auf body.
      if (document.querySelector('[aria-modal="true"]')) return;
      const action = shortcutFor(e, isMac ? 'mac' : 'other');
      if (!action) return;
      if (action === 'prevMonth' || action === 'nextMonth') {
        if (!MONTH_SCREENS.has(active)) return;
        // Alt+Pfeil bleibt in Textfeldern beim Cursor; Strg/⌘+Bild wechselt den Monat immer.
        if (e.altKey && isTextInput(e.target)) return;
        e.preventDefault();
        setMonth((m) => shiftMonth(m, action === 'prevMonth' ? -1 : 1));
        return;
      }
      if (action === 'undo' || action === 'redo') {
        if (isTextInput(e.target)) return;
        const handler = actions.current;
        if (!handler) return;
        e.preventDefault();
        handler[action]();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, isMac]);

  const current = NAV.find((n) => n.id === active) ?? NAV[0]!;
  const title = t(current.labelKey);
  const ctx = useMemo(
    () => ({ bookId, api: api.ledger(bookId), reports: api.reports(bookId), month, setMonth, registerActions }),
    [api, bookId, month, registerActions],
  );

  return (
    <ShellContext.Provider value={ctx}>
      <AssistantContext.Provider value={link}>
        <div
          className={['window', assistantOpen && 'assistant-open', assistantWidth.resizing && 'assistant-resizing']
            .filter(Boolean).join(' ')}
          style={{ '--assistant-width': `${assistantWidth.width}px` } as CSSProperties}
        >
          <Sidebar
            active={active}
            onNavigate={setActive}
            dots={dots}
            bookSwitcher={bookSwitcher}
            bookName={bookName}
            encrypted={bookEncrypted}
            onSettings={() => setSettingsOpen(true)}
          />
          <main>
            <div className="toolbar">
              <h1>{title}</h1>
              {MONTH_SCREENS.has(active) && (
                <nav className="month-nav">
                  <button type="button" className="btn" aria-label={t('month.prev')} title={t('month.prevHint', { key: isMac ? '⌥' : 'Alt' })} onClick={() => setMonth((m) => shiftMonth(m, -1))}>‹</button>
                  <MonthPicker month={month} onChange={setMonth} reports={ctx.reports} />
                  <button type="button" className="btn" aria-label={t('month.next')} title={t('month.nextHint', { key: isMac ? '⌥' : 'Alt' })} onClick={() => setMonth((m) => shiftMonth(m, 1))}>›</button>
                </nav>
              )}
              {assistantShown && <button
                type="button"
                ref={toggle}
                className="btn assistant-toggle"
                aria-expanded={assistantOpen}
                onClick={(e) => (assistantOpen ? closeAssistant() : openAssistant(e.detail === 0))}
              >
                <Icon name="sparkle" />
                {t('assistant.title')}
              </button>}
            </div>
            {active === 'ledger' ? (
              <LedgerScreen
                api={ctx.api}
                bookId={bookId}
                balances={() => api.balances(bookId)}
                month={month}
                onMonthHint={keepMonth}
                registerActions={registerActions}
                jump={jump}
                onJumped={clearJump}
              />
            ) : active === 'balances' ? (
              <div className="content">
                <BalancesPage
                  api={api}
                  bookId={bookId}
                  month={month}
                  ledger={ctx.api}
                  registerActions={registerActions}
                  onOpenLedger={() => setActive('ledger')}
                  onOpenImport={() => setActive('import')}
                />
              </div>
            ) : active === 'deposits' ? (
              <DepositsPage
                key={bookId}
                api={api}
                bookId={bookId}
                month={month}
                ledger={ctx.api}
                registerActions={registerActions}
                onOpenImport={() => setActive('import')}
                onChanged={refreshDue}
              />
            ) : active === 'portfolio' ? (
              <PortfolioPage
                key={bookId}
                api={api}
                bookId={bookId}
                month={month}
                setMonth={setMonth}
                ledger={ctx.api}
                registerActions={registerActions}
                onOpenImport={() => setActive('import')}
                onChanged={refreshMissing}
              />
            ) : active === 'categories' ? (
              <div className="content">
                <CategoriesScreen api={ctx.api} />
              </div>
            ) : active === 'import' ? (
              <div className="content">
                <ImportHub
                  api={api}
                  ledger={ctx.api}
                  bookId={bookId}
                  onNavigate={(screen, target) => {
                    setMonth(target);
                    setActive(screen);
                  }}
                  anonymizeBridge={window.mosaix}
                />
              </div>
            ) : active === 'export' ? (
              <div className="content">
                <ExportPage api={api} bookId={bookId} />
              </div>
            ) : active === 'overview' ? (
              <OverviewScreen key={bookId} api={ctx.reports} ledger={ctx.api} month={month} setMonth={setMonth} onOpenBalances={() => setActive('balances')} onOpenWealth={() => setActive('wealth')} />
            ) : active === 'trend' ? (
              <TrendScreen key={bookId} api={ctx.reports} ledger={ctx.api} month={month} setMonth={setMonth} kind={wealthKind} onKind={setWealthKind} />
            ) : active === 'wealth' ? (
              <WealthScreen
                key={bookId}
                api={ctx.reports}
                month={month}
                setMonth={setMonth}
                kind={wealthKind}
                onKind={setWealthKind}
                onOpenBalances={() => setActive('balances')}
                onOpenDeposits={() => setActive('deposits')}
                onOpenPortfolio={() => setActive('portfolio')}
              />
            ) : active === 'flow' ? (
              <FlowScreen key={bookId} api={ctx.reports} ledger={ctx.api} month={month} />
            ) : (
              <div className="content">
                <Placeholder screen={title} />
              </div>
            )}
          </main>
          {assistantMounted && (
            <AssistantPanel
              open={assistantOpen}
              instant={assistantInstant}
              control={assistant}
              size={assistantWidth}
              review={review}
              step={importStep}
              text={assistantText}
              onText={setAssistantText}
              balance={balance}
              onBalance={setBalance}
              onFix={openFix}
              onClose={closeAssistant}
            />
          )}
          <SettingsModal open={settingsOpen} onClose={closeSettings} bridge={window.mosaix}
            assistant={assistant}
            assistantShown={assistantShown}
            onAssistantShown={showAssistant}
          />
        </div>
      </AssistantContext.Provider>
    </ShellContext.Provider>
  );
}
