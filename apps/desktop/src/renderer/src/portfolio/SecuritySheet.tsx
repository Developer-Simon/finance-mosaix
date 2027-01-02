import { useEffect, useRef, useState } from 'react';
import type { PriceAt, PriceSource, Trade } from '@mosaix/core/portfolio';
import type { SecurityDetail, TradeLinkCandidate } from '@mosaix/core';
import type { PortfolioApi } from '../api/portfolio';
import { useDetail } from '../deposits/useDetail';
import { useSheet } from '../deposits/useSheet';
import { formatDate, monthLabel } from '../deposits/format';
import { errorText, getLocale, t, useLocale } from '../i18n';
import { formatEuro, formatEuroSigned } from '../reports/format';
import { Icon } from '../shell/icons';
import { formatPrice, formatQuantity } from './format';
import { AlignDialog, LinkTradeDialog, TradeLink } from './LinkTradeDialog';
import {
  MergeDialog, RenameDepot, SecurityDeleteDialog, SecurityEditDialog, SecurityMenu, type Commit,
} from './SecurityDialogs';

/** Stück in Hundertmillionsteln. */
const UNITS = 100_000_000;
/** So viele Vorgänge und Kurse zeigt das Blatt, bevor „Alle …“ die ganze Liste holt. */
const SHOWN = 6;

/** Zustand des Bearbeiten-Dialogs, den das Blatt anfordert; die Seite öffnet ihn. */
export interface TradeEditState { mode: 'edit'; trade: Trade }

export interface SecuritySheetProps {
  /** Die gewählte Wertpapier-Id; null, wenn das Blatt zu ist. */
  selected: number | null;
  api: PortfolioApi;
  /** Der angezeigte Monat; Vorgänge und Kurse gelten bis zu ihm. */
  month: string;
  /** Zählt nach jedem Schritt hoch; die Einzelheiten werden dann neu geholt. */
  revision: number;
  /** Führt einen Schritt aus und meldet ihn mit „Rückgängig“, wenn ein Text kommt; wirft bei Ablehnung. */
  commit: Commit;
  onClose(): void;
  /** Nach dem Zusammenführen zeigt die Seite das Ziel. */
  onSelect(intoId: number): void;
  onTrade(state: TradeEditState): void;
  /** Öffnet den Dialog „Invest nachtragen“ der Seite. */
  onInvest(id: number): void;
}

/** Welcher Dialog des Wertpapiers offen ist; null, wenn keiner. */
type SecurityDialog = 'edit' | 'merge' | 'delete' | null;

/** „YYYY-MM“ um `by` Monate verschoben. */
function shiftMonth(month: string, by: number): string {
  const [year = 0, mon = 1] = month.split('-').map(Number);
  const index = year * 12 + (mon - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Ein Kursfeld der Liste: der Monat, sein Wert in Millionstel und die Quelle; ohne Kurs ist die Quelle null. */
interface PriceLine { month: string; micro: number | null; source: PriceSource | null }

/** Zusatz zum Kurs, wenn er nicht aus dem gezeigten Monat stammt. */
function priceNote(price: PriceAt): string | null {
  if (price.kind === 'carried') return t('portfolio.state.carried', { month: monthLabel(price.month) });
  if (price.kind === 'later') return t('portfolio.state.later', { month: monthLabel(price.month) });
  if (price.kind === 'trade') return t('portfolio.state.trade');
  return null;
}

/** Prozent der Kursentwicklung mit Vorzeichen, im Format der Sprache. */
function percent(part: number, of: number): string {
  return new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(part / of);
}

/**
 * Seitenblatt eines Wertpapiers: Wert, Ertrag, Depots, Vorgänge (aufklappen zum Bearbeiten und Löschen) und Kurse.
 * Dialoge liegen außerhalb des Blatts, auf der Seite.
 */
export function SecuritySheet({ selected, api, month, revision, commit, onClose, onSelect, onTrade, onInvest }: SecuritySheetProps) {
  useLocale();
  const { id, open, asideRef, dismiss } = useSheet(selected, onClose);

  // Welcher Vorgang aufgeklappt ist und ob die ganze Liste gezeigt wird; beides gilt nur für dieses Wertpapier und den Monat.
  const [expanded, setExpanded] = useState<number | null>(null);
  const [allTrades, setAllTrades] = useState(false);
  const [allPrices, setAllPrices] = useState(false);
  // Der Vorgang, dessen Buchung die Suche „Buchung wählen“ sucht; null, wenn sie zu ist.
  const [linkingId, setLinkingId] = useState<number | null>(null);
  // Geschätzter Vorgang und Buchung mit anderem Betrag: erst fragen, dann verknüpfen.
  const [conflict, setConflict] = useState<{ trade: Trade; booking: TradeLinkCandidate } | null>(null);
  // Die Ablehnung eines Löschens steht am Vorgang, der sie ausgelöst hat.
  const [failure, setFailure] = useState<{ tradeId: number; text: string } | null>(null);
  // Der offene Dialog des Wertpapiers (Bearbeiten, Zusammenführen, Löschen).
  const [dialog, setDialog] = useState<SecurityDialog>(null);
  // Läuft gerade ein Löschen? Dann wird nichts Weiteres gestartet (kein Doppelklick).
  const busy = useRef(false);
  // Nach dem Löschen schließt das Blatt, sobald der Dialog weg ist; erst dann geht der Fokus an den Auslöser,
  // sonst gäbe der Dialog beim Abbau seinen eigenen Auslöser (den Menüknopf) zurück.
  const leaving = useRef(false);
  useEffect(() => {
    if (dialog === null && leaving.current) {
      leaving.current = false;
      dismiss();
    }
  }, [dialog, dismiss]);
  useEffect(() => {
    setExpanded(null);
    setAllTrades(false);
    setAllPrices(false);
    setLinkingId(null);
    setConflict(null);
    setFailure(null);
    setDialog(null);
  }, [id, month]);

  const detail = useDetail<SecurityDetail | null>(
    () => (id === null
      ? Promise.resolve(null)
      : api.detail(id, month).catch((err: unknown) => {
        // Das Wertpapier gibt es nicht mehr (etwa nach Rückgängig): das Blatt schließt still.
        if ((err as { code?: unknown } | null)?.code === 'not_found') {
          onClose();
          return null;
        }
        throw err;
      })),
    [id, month, revision],
    id,
  );

  const d = detail.data;
  const security = d?.security;
  const shownError = open ? detail.error : null;

  /** Löscht ohne Rückfrage; die Meldung bietet „Rückgängig“ an, die Ablehnung steht am Vorgang. */
  const remove = async (trade: Trade): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setFailure(null);
    try {
      await commit(() => api.removeTrade(trade.id), t('portfolio.toast.deleted', { kind: t(`portfolio.kind.${trade.kind}`) }));
      setExpanded(null);
    } catch (err) {
      setFailure({ tradeId: trade.id, text: errorText(err) });
    } finally {
      busy.current = false;
    }
  };

  /** Verknüpft eine Buchung. Passt sie zu einer Schätzung, wird angeglichen; bei anderem Betrag nach Rückfrage. */
  const link = async (tradeId: number, transactionId: number | null, booking?: TradeLinkCandidate): Promise<void> => {
    const trade = d?.trades.find((tr) => tr.id === tradeId);
    const fits = trade !== undefined && booking !== undefined && (trade.kind === 'buy' ? booking.cents < 0 : booking.cents > 0);
    if (!fits || !trade.estimated || trade.amountCents === null) {
      await commit(() => api.link(tradeId, transactionId));
    } else if (Math.abs(booking.cents) === trade.amountCents) {
      await commit(() => api.link(tradeId, transactionId, true));
    } else {
      setConflict({ trade, booking });
    }
  };

  // Vorgänge bis zum Monatsende, neueste zuerst; sechs, dann alle.
  const trades = d === null || d === undefined ? [] : d.trades.filter((tr) => tr.date.slice(0, 7) <= month);
  const tradeRows = allTrades ? trades : trades.slice(0, SHOWN);

  // Kurse: ohne „Alle anzeigen“ die sechs Monate bis zum gezeigten, ab dem ersten Vorgang.
  const prices = d === null || d === undefined ? [] : d.prices;
  const byMonth = new Map(prices.map((p) => [p.month, p]));
  const firstMonth = trades.reduce<string | null>((first, tr) => {
    const m = tr.date.slice(0, 7);
    return first === null || m < first ? m : first;
  }, null);
  const recent: PriceLine[] = [];
  for (let back = 0; back < SHOWN; back += 1) {
    const m = shiftMonth(month, -back);
    if (firstMonth !== null && m < firstMonth) break;
    const p = byMonth.get(m);
    recent.push({ month: m, micro: p?.value?.micro ?? null, source: p?.value ? p.source : null });
  }
  const allLines: PriceLine[] = [...prices]
    .filter((p) => p.month <= month)
    .sort((a, b) => (a.month < b.month ? 1 : -1))
    .map((p) => ({ month: p.month, micro: p.value?.micro ?? null, source: p.value ? p.source : null }));
  const priceLines = allPrices ? allLines : recent;

  // Ertrag: Kursgewinn, Verkaufsgewinn und Dividenden; „Zusammen“ unabhängig von Filtern.
  const perf = d?.performance ?? null;
  const dividends = (d?.dividendsByYear ?? []).reduce((sum, y) => sum + y.cents, 0);
  const total = perf === null ? null : perf.gainCents + perf.realisedCents + dividends;
  const perShare = perf !== null && d !== null && d !== undefined && d.quantity > 0
    ? formatEuro(Math.round((perf.investCents * UNITS) / d.quantity))
    : null;

  const note = d?.price ? priceNote(d.price) : null;

  const code = security === undefined ? '' : security.isin !== null
    ? `${t('portfolio.sheet.isin')} ${security.isin}`
    : (security.symbol ?? security.excelCode) !== null ? `${t('portfolio.sheet.symbol')} ${security.symbol ?? security.excelCode}` : '';

  return (
    <>
      <aside
        ref={asideRef}
        className={`dep-sheet pf-sheet${open ? ' on' : ''}`}
        aria-label={t('portfolio.sheet.label')}
        {...(open ? {} : ({ inert: '' } as object))}
      >
        <header className="dep-sheet-head">
          <div className="dep-sheet-title">
            <h2 title={security?.name ?? undefined}>{security?.name ?? ''}</h2>
            <span className="dep-sub num">{[code, monthLabel(month)].filter((s) => s !== '').join(' · ')}</span>
          </div>
          {d !== null && d !== undefined && (
            <SecurityMenu
              onEdit={() => setDialog('edit')}
              onMerge={() => setDialog('merge')}
              onDelete={() => setDialog('delete')}
            />
          )}
          <button
            type="button"
            className="btn ghost icon-only dep-sheet-close"
            aria-label={t('portfolio.close')}
            title={t('portfolio.close')}
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="dep-sheet-body">
          {shownError !== null && <p className="dep-alert" role="alert">{shownError}</p>}
          {d !== null && d !== undefined && (
            <>
              <div className="dep-sheet-stand num">{formatEuro(d.valueCents)}</div>
              {d.quantity > 0 && d.price !== null && (
                <span className="dep-sub num">
                  {`${t('portfolio.sheet.shares', { n: formatQuantity(d.quantity) })} ${t('portfolio.sheet.perShare', { price: formatPrice(d.price.micro) })}`}
                  {note !== null && ` · ${note}`}
                </span>
              )}

              <section className="pf-sheet-sec">
                <h3>{t('portfolio.sheet.performance')}</h3>
                {perf === null ? (
                  <div className="pf-sheet-missing">
                    <span>{t('portfolio.sheet.investMissing')}</span>
                    <button type="button" className="btn" onClick={() => id !== null && onInvest(id)}>{t('portfolio.invest.add')}</button>
                  </div>
                ) : (
                  <dl className="pf-facts num">
                    <dt>{t('portfolio.sheet.investPerShare')}</dt>
                    <dd>{perShare ?? '–'}</dd>
                    {d.quantity > 0 && (
                      <>
                        <dt>{t('portfolio.sheet.gain')}</dt>
                        <dd>
                          {formatEuroSigned(perf.gainCents)}
                          {perf.investCents > 0 && ` · ${percent(perf.gainCents, perf.investCents)}`}
                        </dd>
                      </>
                    )}
                    {(d.quantity === 0 || perf.realisedCents !== 0) && (
                      <>
                        <dt>{t('portfolio.sheet.realised')}</dt>
                        <dd>
                          {formatEuroSigned(perf.realisedCents)}
                          {d.quantity === 0 && perf.soldInvestCents > 0 && ` · ${percent(perf.realisedCents, perf.soldInvestCents)}`}
                        </dd>
                      </>
                    )}
                    <dt>{t('portfolio.sheet.dividends')}</dt>
                    <dd>{formatEuro(dividends)}</dd>
                    <dt className="pf-facts-total">{t('portfolio.sheet.total')}</dt>
                    <dd className="pf-facts-total">{total === null ? '–' : formatEuroSigned(total)}</dd>
                  </dl>
                )}
              </section>

              {d.dividendsByYear.length > 0 && (
                <section className="pf-sheet-sec">
                  <h3>{t('portfolio.sheet.dividends')}</h3>
                  {d.dividendsByYear.map((y) => (
                    <div key={y.year} className="pf-sheet-line num">
                      <span>{y.year}</span>
                      <span>{formatEuro(y.cents)}</span>
                    </div>
                  ))}
                </section>
              )}

              <section className="pf-sheet-sec">
                <h3>{t('portfolio.sheet.depots')}</h3>
                {d.depots.map((dep) => (
                  <div key={dep.depotId ?? 'none'} className="pf-sheet-line num">
                    <span>{dep.name ?? t('portfolio.form.noDepot')}</span>
                    <span className="pf-depot-end">
                      {t('portfolio.sheet.shares', { n: formatQuantity(dep.quantity) })}
                      {dep.depotId !== null && dep.name !== null && (
                        <RenameDepot api={api} depotId={dep.depotId} name={dep.name} commit={commit} />
                      )}
                    </span>
                  </div>
                ))}
              </section>

              <section className="pf-sheet-sec">
                <h3>{t('portfolio.sheet.trades')}</h3>
                <ul className="pf-trades">
                  {tradeRows.map((tr) => {
                    const isOpen = expanded === tr.id;
                    const free = tr.kind === 'buy' && tr.amountCents === 0;
                    const kind = free ? t('portfolio.sheet.free') : t(`portfolio.kind.${tr.kind}`);
                    // Auch ein Depot ohne Bestand hat seinen Namen; die Nummer bleibt nur für ein unbekanntes.
                    const depotName = (id: number) => d.depotNames.find((x) => x.id === id)?.name ?? t('portfolio.sheet.depotNumber', { id: String(id) });
                    const quantity = tr.kind === 'split' && tr.split !== null
                      ? `${tr.split.old} → ${tr.split.new}`
                      : tr.kind === 'transfer'
                        ? `${depotName(tr.depotId ?? 0)} → ${tr.toDepotId == null ? t('portfolio.trade.foreign') : depotName(tr.toDepotId)}`
                        : tr.kind === 'dividend' || tr.kind === 'split' ? '' : t('portfolio.sheet.shares', { n: formatQuantity(tr.quantity) });
                    const amount = tr.kind === 'split' || tr.kind === 'transfer' ? '' : tr.amountCents === null ? '–' : formatEuro(tr.amountCents);
                    return (
                      <li key={tr.id} className="pf-trade">
                        <button
                          type="button"
                          className="pf-trade-head"
                          aria-expanded={isOpen}
                          onClick={() => setExpanded(isOpen ? null : tr.id)}
                        >
                          <span className="pf-trade-main">
                            <span>{quantity === '' ? kind : `${kind} · ${quantity}`}</span>
                            <span className="dep-sub num">
                              {formatDate(tr.date)}
                              {tr.estimated && <span className="pf-estimated">{t('portfolio.estimated')}</span>}
                              {tr.kind !== 'open' && tr.kind !== 'split' && tr.kind !== 'transfer' && !free && (
                                <span className="pf-linkstate">
                                  {tr.booking !== null && <Icon name="link" />}
                                  {t(tr.booking !== null ? 'portfolio.sheet.linked' : 'portfolio.sheet.unlinked')}
                                </span>
                              )}
                            </span>
                          </span>
                          <b className="num">{amount}</b>
                        </button>
                        {isOpen && (
                          <div className="pf-trade-actions">
                            <button type="button" className="btn with-icon" onClick={() => onTrade({ mode: 'edit', trade: tr })}>
                              <Icon name="edit" />{t('portfolio.edit')}
                            </button>
                            <button type="button" className="btn danger with-icon" onClick={() => void remove(tr)}>
                              <Icon name="trash" />{t('portfolio.delete')}
                            </button>
                          </div>
                        )}
                        {isOpen && !free && tr.kind !== 'open' && tr.kind !== 'split' && tr.kind !== 'transfer' && (
                          <TradeLink
                            api={api}
                            tradeId={tr.id}
                            booking={tr.booking}
                            onLink={(transactionId, booking) => link(tr.id, transactionId, booking)}
                            onChoose={() => setLinkingId(tr.id)}
                          />
                        )}
                        {failure !== null && failure.tradeId === tr.id && <p className="dep-alert" role="alert">{failure.text}</p>}
                      </li>
                    );
                  })}
                </ul>
                {!allTrades && trades.length > SHOWN && (
                  <p><button type="button" className="btn" onClick={() => setAllTrades(true)}>{t('portfolio.sheet.allTrades', { n: trades.length })}</button></p>
                )}
              </section>

              <section className="pf-sheet-sec">
                <h3>{t('portfolio.sheet.prices')}</h3>
                {priceLines.map((p) => (
                  <div key={p.month} className="pf-sheet-line num">
                    <span>{monthLabel(p.month)}</span>
                    <span>
                      <span className="pf-source">{t(`portfolio.source.${p.source ?? 'missing'}`)}</span>
                      {' '}
                      {p.micro === null ? '–' : `${formatPrice(p.micro)} €`}
                    </span>
                  </div>
                ))}
                {!allPrices && allLines.length > SHOWN && (
                  <p><button type="button" className="btn" onClick={() => setAllPrices(true)}>{t('portfolio.sheet.allPrices')}</button></p>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    {dialog !== null && security !== undefined && d !== null && d !== undefined && dialog === 'edit' && (
      <SecurityEditDialog api={api} security={security} commit={commit} onClose={() => setDialog(null)} />
    )}
    {dialog === 'merge' && security !== undefined && d !== null && d !== undefined && (
      <MergeDialog
        api={api}
        id={security.id}
        trades={d.trades.length}
        commit={commit}
        onDone={(intoId) => {
          setDialog(null);
          onSelect(intoId);
        }}
        onClose={() => setDialog(null)}
      />
    )}
    {dialog === 'delete' && security !== undefined && d !== null && d !== undefined && (
      <SecurityDeleteDialog
        api={api}
        id={security.id}
        trades={d.trades.length}
        prices={d.prices.length}
        commit={commit}
        onDone={() => {
          leaving.current = true;
          setDialog(null);
        }}
        onClose={() => setDialog(null)}
      />
    )}
    {linkingId !== null && (
      <LinkTradeDialog
        api={api}
        tradeId={linkingId}
        onLink={async (transactionId, booking) => {
          await link(linkingId, transactionId, booking);
          setLinkingId(null);
        }}
        onClose={() => setLinkingId(null)}
      />
    )}
    {conflict !== null && conflict.trade.amountCents !== null && (
      <AlignDialog
        trade={{ ...conflict.trade, amountCents: conflict.trade.amountCents }}
        booking={conflict.booking}
        onChoose={(align) => commit(() => (align
          ? api.link(conflict.trade.id, conflict.booking.transactionId, true)
          : api.link(conflict.trade.id, conflict.booking.transactionId)))}
        onClose={() => setConflict(null)}
      />
    )}
    </>
  );
}
