import { useCallback, useEffect, useRef, useState } from 'react';
import type { TradeLinkCandidate } from '@mosaix/core';
import type { PortfolioApi } from '../api/portfolio';
import { DialogHead } from '../balances/DialogHead';
import { formatDate } from '../deposits/format';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';

/** Wie viele Treffer die Suche liefert; steht auch in der Kernfunktion. */
const LIMIT = 50;
/** Nach dem letzten Tastendruck wartet die Suche so lange. */
const DEBOUNCE_MS = 200;

export interface LinkTradeDialogProps {
  api: PortfolioApi;
  tradeId: number;
  /** Verknüpft die Buchung; wirft bei Ablehnung, dann bleibt der Dialog offen und zeigt die Meldung. */
  onLink(transactionId: number): Promise<void>;
  onClose(): void;
}

/** Dialog „Buchung verknüpfen“ für einen Vorgang: neueste unverknüpfte Buchungen, Suche nach Text oder Betrag. */
export function LinkTradeDialog({ api, tradeId, onLink, onClose }: LinkTradeDialogProps) {
  useLocale();
  const [query, setQuery] = useState('');
  // null, solange die erste Antwort fehlt; danach die Treffer der letzten Suche.
  const [rows, setRows] = useState<TradeLinkCandidate[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  // Jede Suche bekommt eine Nummer; nur die Antwort der neuesten Suche wird angezeigt.
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const search = useCallback((q: string) => {
    seq.current += 1;
    const mine = seq.current;
    api.candidates(tradeId, q).then(
      (found) => {
        if (mine !== seq.current) return;
        setRows(found);
        setError(null);
        // Eine Auswahl, die in den neuen Treffern fehlt, wird aufgehoben: „Verknüpfen“ bleibt dann gesperrt.
        setPicked((p) => (p !== null && found.some((c) => c.transactionId === p) ? p : null));
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        setError(errorText(err));
      },
    );
  }, [api, tradeId]);

  // Beim Öffnen die neuesten Buchungen; danach sucht das Tippen mit Verzögerung.
  useEffect(() => {
    search('');
    return () => {
      seq.current += 1;
      clearTimeout(timer.current);
    };
  }, [search]);

  const onQuery = (value: string) => {
    setQuery(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => search(value), DEBOUNCE_MS);
  };

  const submit = async () => {
    if (picked === null || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onLink(picked);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={t('portfolio.link.title')} className="dep-dialog">
      <DialogHead icon="link" title={t('portfolio.link.title')} />
      <div className="dep-form">
        <label className="wide">
          {t('portfolio.link.search')}
          <input
            type="search"
            aria-label={t('portfolio.link.search')}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter verknüpft nichts; die Auswahl geschieht mit der Maus, den Pfeiltasten oder „Verknüpfen“.
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
        </label>

        <fieldset className="wide dep-pick-list">
          <legend>{t('portfolio.link.results')}</legend>
          {rows !== null && rows.length === 0 && <p className="dep-sub">{t('portfolio.link.none')}</p>}
          {(rows ?? []).map((c) => (
            <label key={c.transactionId} className="dep-pick-row">
              <input
                type="radio"
                name="booking"
                checked={picked === c.transactionId}
                onChange={() => setPicked(c.transactionId)}
              />
              <span>
                {c.text}
                <br />
                <span className="dep-sub">{formatDate(c.date)}</span>
              </span>
              <b className="num">{formatEuro(c.cents)}</b>
            </label>
          ))}
        </fieldset>
        {rows !== null && rows.length === LIMIT && <p className="wide dep-sub">{t('portfolio.link.limit')}</p>}

        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button
            type="button"
            className="btn primary"
            disabled={picked === null || busy}
            onClick={() => void submit()}
          >
            {t('portfolio.link.link')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export interface TradeLinkProps {
  api: PortfolioApi;
  tradeId: number;
  /** Die verknüpfte Buchung; null, wenn der Vorgang frei ist. */
  booking: TradeLinkCandidate | null;
  /** Verknüpft mit `transactionId`, null löst; wirft bei Ablehnung. */
  onLink(transactionId: number | null): Promise<void>;
  /** Öffnet die Suche „Buchung wählen“ der Seite. */
  onChoose(): void;
}

/**
 * Verknüpfung am aufgeklappten Vorgang. Vorschläge holt sie erst beim Mounten, also beim Aufklappen.
 * Verknüpft zeigt sie Datum, Text und „Lösen“.
 */
export function TradeLink({ api, tradeId, booking, onLink, onChoose }: TradeLinkProps) {
  useLocale();
  const [suggestions, setSuggestions] = useState<TradeLinkCandidate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const linked = booking !== null;

  useEffect(() => {
    if (linked) return;
    let live = true;
    api.candidates(tradeId).then(
      (found) => {
        if (live) setSuggestions(found);
      },
      (err: unknown) => {
        if (live) setLoadError(errorText(err));
      },
    );
    return () => {
      live = false;
    };
  }, [api, tradeId, linked]);

  // Sperre gegen Doppelklick: Verknüpfen und Lösen laufen nur einmal gleichzeitig.
  const pending = useRef(false);
  const act = async (transactionId: number | null) => {
    if (pending.current) return;
    pending.current = true;
    setActionError(null);
    try {
      await onLink(transactionId);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      pending.current = false;
    }
  };

  if (booking !== null) {
    return (
      <div className="pf-booking">
        <span className="pf-booking-text">{`${formatDate(booking.date)} · ${booking.text}`}</span>
        <button type="button" className="btn" onClick={() => void act(null)}>{t('portfolio.link.unlink')}</button>
        {actionError !== null && <p className="dep-alert" role="alert">{actionError}</p>}
      </div>
    );
  }

  return (
    <div className="pf-booking">
      {(suggestions ?? []).map((c) => (
        <div key={c.transactionId} className="pf-booking-row">
          <span className="pf-booking-text">{`${formatDate(c.date)} · ${c.text}`}</span>
          <b className="num">{formatEuro(c.cents)}</b>
          <button type="button" className="btn" onClick={() => void act(c.transactionId)}>{t('portfolio.link.link')}</button>
        </div>
      ))}
      <button type="button" className="btn" onClick={onChoose}>{t('portfolio.link.pick')}</button>
      {loadError !== null && <p className="dep-alert" role="alert">{loadError}</p>}
      {actionError !== null && <p className="dep-alert" role="alert">{actionError}</p>}
    </div>
  );
}
