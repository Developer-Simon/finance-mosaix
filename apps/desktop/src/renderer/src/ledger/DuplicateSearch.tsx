import { useEffect, useState } from 'react';
import { formatCents } from '@mosaix/core/money';
import type { Transaction } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import { errorText, t } from '../i18n';
import { listCell, netCents, type Lookups } from './listModel';

const SEARCH_DEBOUNCE_MS = 200;

/** Partnersuche über alle Monate; ohne Eingabe stehen dort ähnliche Buchungen. */
export function DuplicateSearch({ api, lookups, first, query, onQuery, onPick, onError }: {
  api: LedgerApi;
  lookups: Lookups;
  first: Transaction;
  query: string;
  onQuery(query: string): void;
  onPick(tx: Transaction): void;
  onError(message: string): void;
}) {
  const [similar, setSimilar] = useState<Transaction[] | null>(null);
  const [hits, setHits] = useState<Transaction[] | null>(null);
  const q = query.trim();

  useEffect(() => {
    let live = true;
    api.duplicateCandidates(first.id).then(
      (found) => {
        if (live) setSimilar(found);
      },
      (err: unknown) => {
        if (live) onError(errorText(err));
      },
    );
    return () => {
      live = false;
    };
  }, [api, first.id, onError]);

  // Eine Antwort auf eine frühere Eingabe wird verworfen.
  useEffect(() => {
    if (q === '') {
      setHits(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api.transactions({ q }).then(
        (found) => {
          if (live) setHits(found.filter((tx) => tx.id !== first.id));
        },
        (err: unknown) => {
          if (live) onError(errorText(err));
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, q, first.id, onError]);

  const shown = q === '' ? similar : hits;
  return (
    <div className="dup-step">
      <input
        type="search"
        autoFocus
        className="dup-search"
        aria-label={t('ledger.dup.search.label')}
        placeholder={t('ledger.dup.search.placeholder')}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
      />
      {q === '' && shown !== null && shown.length > 0 && <h3>{t('ledger.dup.search.similar')}</h3>}
      {shown !== null && shown.length === 0 && (
        <p className="dup-empty">{t(q === '' ? 'ledger.dup.search.noSimilar' : 'ledger.dup.search.none')}</p>
      )}
      <ul className="dup-hits">
        {(shown ?? []).map((tx) => (
          <li key={tx.id}>
            <button type="button" onClick={() => onPick(tx)}>
              <span className="dup-hit-text">{tx.text || t('ledger.dup.empty')}</span>
              <span className="dup-amount">{formatCents(netCents(tx))}</span>
              <span className="dup-hit-meta">{`${listCell(tx, 'date', lookups).display} · ${listCell(tx, 'account', lookups).display}`}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
