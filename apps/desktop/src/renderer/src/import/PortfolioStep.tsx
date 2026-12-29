import { useState } from 'react';
import { formatCents } from '@mosaix/core/money';
import type { OpeningMove, PortfolioAction, PortfolioReview, PositionReview, PriceRow, QuantityRow } from '../api/imports';
import { formatDate, monthLabel } from '../deposits/format';
import { formatPrice, formatQuantity } from '../portfolio/format';
import { getLocale, t } from '../i18n';
import { Icon } from '../shell/icons';
import { useGlide } from '../ui/useGlide';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { actionLabel } from './labels';
import { bulkPortfolio, decidedOf, duplicateBooking, isOpen, openCount } from './portfolioRows';

/** Zahl der offenen Entscheidungen einer Position. */
function openIn(position: PositionReview, decisions: Record<string, PortfolioAction>): number {
  let open = 0;
  if (position.openingMove && isOpen(position.openingMove, decisions)) open += 1;
  for (const row of position.quantities) if (isOpen(row, decisions)) open += 1;
  for (const row of position.prices) if (row.status === 'conflict' && isOpen(row, decisions)) open += 1;
  return open;
}

/** Ohne Änderung: nur Stücke, die früher gelassen wurden, und unveränderte Kurse; kein Anfangsbestand, kein Hinweis. */
function isQuiet(position: PositionReview, decisions: Record<string, PortfolioAction>): boolean {
  return position.opening === null
    && position.openingMove === null
    && position.problem === null
    && position.quantities.every((row) => row.note === 'left')
    && position.prices.every((row) => row.status === 'unchanged')
    && openIn(position, decisions) === 0;
}

/** Auswahl einer Stückzahl-Zeile: Buchungen zuerst, dann schätzen oder lassen; nur was die Zeile erlaubt. */
function quantityChoices(row: QuantityRow): MenuChoice<PortfolioAction | ''>[] {
  const choices: MenuChoice<PortfolioAction | ''>[] = [];
  if (row.defaultAction === null) choices.push({ value: '', label: t('import.action.choose') });
  for (const entry of row.evidence) {
    const value = `booking:${entry.ref}` as PortfolioAction;
    if (!row.allowed.includes(value)) continue;
    choices.push({
      value, label: `${formatDate(entry.date)} · ${entry.text} · ${formatCents(entry.cents)}`, icon: 'ledger',
      shown: t('import.pf.src.booking', { amount: formatCents(entry.cents) }),
    });
  }
  if (row.allowed.includes('estimate')) {
    choices.push({
      value: 'estimate', label: t(row.side === 'buy' ? 'import.pf.buy' : 'import.pf.sell'), icon: 'approx',
      shown: row.amountCents !== null ? t('import.pf.src.estimate', { amount: formatCents(row.amountCents) }) : t('import.pf.src.estimateOnly'),
    });
  }
  if (row.allowed.includes('gift')) {
    choices.push({ value: 'gift', label: t('import.pf.gift'), icon: 'gift', shown: t('import.pf.src.gift', { amount: formatCents(0) }) });
  }
  if (row.allowed.includes('leave')) choices.push({ value: 'leave', label: t('import.pf.leave'), icon: 'ban' });
  return choices;
}

/** Entscheidung des Anfangsbestands; ohne Vorgabe zählt nur eine gültige Wahl. */
function openingDecided(move: OpeningMove, decisions: Record<string, PortfolioAction>): PortfolioAction | null {
  return decidedOf({ key: move.key, defaultAction: null, allowed: move.allowed }, decisions);
}

/** Auswahl des Anfangsbestands: Anfang zurücksetzen oder behalten. */
function openingChoices(move: OpeningMove, decided: PortfolioAction | null): MenuChoice<PortfolioAction | ''>[] {
  const labels = { reset: 'import.pf.reset', keep: 'import.pf.keep' } as const;
  const choices: MenuChoice<PortfolioAction | ''>[] = [];
  if (decided === null) choices.push({ value: '', label: t('import.action.choose') });
  for (const action of move.allowed) choices.push({ value: action, label: t(labels[action]) });
  return choices;
}

/** Auswahl eines Kurses: Excel übernehmen oder App behalten. */
function priceChoices(row: PriceRow): MenuChoice<PortfolioAction | ''>[] {
  const choices: MenuChoice<PortfolioAction | ''>[] = [];
  if (row.defaultAction === null) choices.push({ value: '', label: t('import.action.choose') });
  for (const action of row.allowed) choices.push({ value: action, label: actionLabel(action, false) });
  return choices;
}

interface PositionBlockProps {
  position: PositionReview;
  decisions: Record<string, PortfolioAction>;
  onDecide(key: string, action: PortfolioAction): void;
}

/** Eine Position: Anfangsbestand, Stückzahl-Zeilen nach Monat und zusammengefasste Kurse. */
function PositionBlock({ position, decisions, onDecide }: PositionBlockProps) {
  const [pricesOpen, setPricesOpen] = useState<boolean | null>(null);
  const priceChanges = position.prices.filter((row) => row.status !== 'unchanged');
  const newPrices = priceChanges.filter((row) => row.status === 'new').length;
  const differentPrices = priceChanges.length - newPrices;
  const openPrice = position.prices.some((row) => row.status === 'conflict' && isOpen(row, decisions));
  // Bei offenem Konflikt aufgeklappt, sonst nach Wahl des Nutzers.
  const expanded = pricesOpen ?? openPrice;

  return (
    <section className="portfolio-position" aria-label={position.name} data-card={position.id}>
      <h3 className="portfolio-name">{position.name}</h3>
      {position.opening !== null && (
        <p className="import-hint">{t('import.pf.opening', { q: formatQuantity(position.opening.quantity) })}</p>
      )}
      {position.problem !== null && (
        <p className="import-error" role="alert">{t('import.pf.oversold', { date: formatDate(position.problem.date) })}</p>
      )}
      {position.openingMove !== null && (
        <div className={`portfolio-row${isOpen(position.openingMove, decisions) ? ' open' : ''}`}>
          <p className="import-hint">{t('import.pf.move', { from: monthLabel(position.openingMove.from), to: monthLabel(position.openingMove.to) })}</p>
          <SelectMenu
            hideLabel
            label={`${position.name}, ${t('import.pf.kind.opening')} ${monthLabel(position.openingMove.to)}`}
            value={openingDecided(position.openingMove, decisions) ?? ''}
            choices={openingChoices(position.openingMove, openingDecided(position.openingMove, decisions))}
            onChange={(next) => { if (next !== '') onDecide(position.openingMove!.key, next); }}
          />
        </div>
      )}
      {position.quantities.length > 0 && (
        <div className="portfolio-table">
          <div className="portfolio-head" aria-hidden="true">
            <span>{t('import.pf.col.month')}</span>
            <span>{t('import.pf.col.units')}</span>
            <span>{t('import.pf.col.diff')}</span>
            <span>{t('import.pf.col.source')}</span>
          </div>
          <ul className="portfolio-rows">
            {position.quantities.map((row) => {
              const decided = decidedOf(row, decisions);
              const sign = row.side === 'buy' ? '+' : '−';
              return (
                <li key={row.key} className={`portfolio-row${isOpen(row, decisions) ? ' open' : ''}`}>
                  <span className="portfolio-month">{monthLabel(row.month)}</span>
                  <span className="portfolio-units">{`${formatQuantity(row.from)} → ${formatQuantity(row.to)}`}</span>
                  <span className="portfolio-rest">{`${sign}${formatQuantity(row.rest)}`}</span>
                  {row.allowed.length > 0 && (
                    <SelectMenu
                      hideLabel
                      label={`${position.name}, ${t('import.pf.kind.quantity')} ${monthLabel(row.month)}`}
                      value={decided ?? ''}
                      choices={quantityChoices(row)}
                      onChange={(next) => { if (next !== '') onDecide(row.key, next); }}
                    />
                  )}
                  {row.note === 'bridge' && <span className="import-hint"><Icon name="info" />{t('import.pf.bridge', { month: monthLabel(row.month) })}</span>}
                  {row.note === 'maybe_sold' && <span className="import-hint"><Icon name="info" />{t('import.pf.maybeSold')}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {priceChanges.length > 0 && (
        <div className="portfolio-prices">
          <button
            type="button"
            className="terms-toggle"
            aria-expanded={expanded}
            onClick={() => setPricesOpen(!expanded)}
          >
            <Icon name="chevron" />{t('import.pf.prices', { n: newPrices, m: differentPrices })}
          </button>
          {expanded && (
            <div className="reveal">
              <div className="portfolio-table">
                <div className="portfolio-head" aria-hidden="true">
                  <span>{t('import.pf.col.month')}</span>
                  <span>{t('import.pf.col.excel')}</span>
                  <span>{t('import.pf.col.app')}</span>
                  <span>{t('import.pf.col.choice')}</span>
                </div>
                <ul className="portfolio-rows">
                  {priceChanges.map((row) => (
                    <li key={row.key} className={`portfolio-row${isOpen(row, decisions) ? ' open' : ''}`}>
                      <span className="portfolio-month">{monthLabel(row.month)}</span>
                      <span className="portfolio-units">{row.excelMicro !== null ? formatPrice(row.excelMicro) : '–'}</span>
                      <span className="portfolio-rest">{row.appMicro !== null ? formatPrice(row.appMicro) : '–'}</span>
                      {row.allowed.length > 0 && (
                        <SelectMenu
                          hideLabel
                          label={`${position.name}, ${t('import.pf.kind.price')} ${monthLabel(row.month)}`}
                          value={decidedOf(row, decisions) ?? ''}
                          choices={priceChoices(row)}
                          onChange={(next) => { if (next !== '') onDecide(row.key, next); }}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export interface PortfolioStepProps {
  review: PortfolioReview;
  /** Entscheidungen des Depot-Schritts, Zeilenschlüssel → Aktion. */
  decisions: Record<string, PortfolioAction>;
  /** Eine Anfrage läuft; „Weiter“ ist dann gesperrt. */
  busy: boolean;
  error: string | null;
  onDecide(key: string, action: PortfolioAction): void;
  onDecideMany(decisions: Record<string, PortfolioAction>): void;
  onBack(): void;
  onNext(): void;
}

export function PortfolioStep({ review, decisions, busy, error, onDecide, onDecideMany, onBack, onNext }: PortfolioStepProps) {
  const open = openCount(review, decisions);
  const problem = review.positions.some((p) => p.problem !== null);
  // Schlägt die letzte Anfrage fehl, zeigt die Liste eine alte Antwort: dann darf es nicht weitergehen.
  const stale = error !== null;
  // Dieselbe Buchung in zwei Zeilen: nicht weitergehen, bis eine Zeile wechselt.
  const bookingTwice = duplicateBooking(review, decisions);
  // Positionen mit offener Wahl oder Problem zuerst; sonst bleibt die Excel-Reihenfolge.
  const visible = review.positions.filter((p) => !isQuiet(p, decisions));
  const quiet = review.positions.length - visible.length;
  const sorted = [...visible].sort((a, b) => Number(needsChoice(b)) - Number(needsChoice(a)));
  // Abweichungen: Stückzahl-Zeilen ohne „früher gelassen“ und Anfangsbestände.
  const deviations = review.positions.reduce(
    (n, p) => n + p.quantities.filter((q) => q.note !== 'left').length + (p.openingMove !== null ? 1 : 0),
    0,
  );

  const list = useGlide<HTMLDivElement>(sorted.map((p) => p.id).join('|'));

  function needsChoice(p: PositionReview): boolean {
    return p.problem !== null || openIn(p, decisions) > 0;
  }

  return (
    <div className="portfolio-step review-panel" ref={list}>
      {review.positions.length === 0 && <p className="review-card review-empty">{t('import.pf.empty')}</p>}
      {review.positions.length > 0 && (
        <div className="review-bar">
          <p className="import-hint">{t('import.pf.summary', { n: deviations, m: open })}</p>
          <div className="portfolio-bulk">
            <button type="button" className="btn" disabled={busy} onClick={() => onDecideMany(bulkPortfolio(review, 'estimate'))}>
              {t('import.pf.addAll')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => onDecideMany(bulkPortfolio(review, 'leave'))}>
              {t('import.pf.leaveAll')}
            </button>
          </div>
        </div>
      )}
      {sorted.map((position) => (
        <PositionBlock key={position.id} position={position} decisions={decisions} onDecide={onDecide} />
      ))}
      {quiet > 0 && <p className="review-hint">{t('import.pf.unchanged', { n: quiet })}</p>}
      {error !== null && <p className="import-error" role="alert">{error}</p>}
      {bookingTwice && <p className="import-error" role="alert">{t('import.pf.bookingTwice')}</p>}
      <footer className="review-foot">
        {open > 0 && (
          <span className="review-warn review-open"><Icon name="alert" />{t('import.conflictsOpen', { n: open })}</span>
        )}
        <button type="button" className="btn" onClick={onBack}>{t('import.back')}</button>
        <button
          type="button"
          className="btn primary with-icon"
          disabled={busy || open > 0 || problem || stale || bookingTwice}
          onClick={onNext}
        >
          {t('import.next')}<Icon name="chevron" />
        </button>
      </footer>
    </div>
  );
}
