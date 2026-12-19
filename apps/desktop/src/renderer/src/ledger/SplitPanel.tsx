import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import type { LedgerOp, Transaction, TransactionInput } from '@mosaix/core';
import { t } from '../i18n';
import { ChoiceEditor, type Choice } from './ChoiceEditor';
import { categoryPath, netCents, toInput, type Lookups } from './listModel';

interface PartRow {
  key: number;
  lineId?: number;
  categoryId: number | null;
  amountText: string;
  linkedLineId: number | null;
}

type Picker = 'rest' | number | null;

const CLOSE_MS = 240;
const CLOSE_MS_REDUCED = 150;
const SEARCH_DEBOUNCE_MS = 200;

/** Betrag aus dem Eingabetext in Cent, null wenn er nicht gelesen werden kann. */
function parseCents(text: string): number | null {
  try {
    return parseAmountInput(text).cents;
  } catch {
    return null;
  }
}

function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

function categoryChoices(lookups: Lookups): Choice[] {
  return lookups.categories.flatMap((top) =>
    top.children.length === 0
      ? [{ id: top.id, label: top.name }]
      : top.children.map((child) => ({ id: child.id, label: `${top.name} / ${child.name}` })),
  );
}

export function SplitPanel({ tx, lookups, searchTransactions, onApply, onClose }: {
  tx: Transaction;
  lookups: Lookups;
  searchTransactions(q: string): Promise<Transaction[]>;
  onApply(op: LedgerOp): void;
  onClose(): void;
}) {
  const restLine = tx.lines[0];
  const [total, setTotal] = useState(() => formatCents(tx.totalCents ?? netCents(tx)));
  const [restCategoryId, setRestCategoryId] = useState<number | null>(restLine?.categoryId ?? null);
  const [rows, setRows] = useState<PartRow[]>(() =>
    tx.lines.slice(1).map((line, index) => ({
      key: index + 1,
      lineId: line.id,
      categoryId: line.categoryId,
      amountText: line.linkedLineId === null && line.expression !== null
        ? line.expression
        : formatCents(line.amountCents),
      linkedLineId: line.linkedLineId,
    })),
  );
  const [picker, setPicker] = useState<Picker>(null);
  const [searchKey, setSearchKey] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Transaction[]>([]);
  const [closing, setClosing] = useState(false);

  const nextKey = useRef(1000);
  const totalRef = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();

  const choices = useMemo(() => categoryChoices(lookups), [lookups]);

  useEffect(() => {
    totalRef.current?.focus();
    const returnFocus = opener.current;
    return () => {
      clearTimeout(closeTimer.current);
      returnFocus?.focus?.();
    };
  }, []);

  useEffect(() => {
    if (searchKey === null) return;
    const q = query.trim();
    if (q === '') {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchTransactions(q)
        .then((found) => {
          // Die Buchung selbst, geteilte Buchungen und schon verknüpfte Treffer kann der Server nicht als Ziel nehmen.
          const linkable = found.filter((candidate) =>
            candidate.id !== tx.id
            && candidate.totalCents === null
            && (candidate.lines[0]?.linkedLineId ?? null) === null,
          );
          if (!cancelled) setHits(linkable);
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, searchKey, searchTransactions, tx.id]);

  const totalCents = parseCents(total);
  const rowCents = rows.map((row) => parseCents(row.amountText));
  const allValid = rowCents.every((cents) => cents !== null);
  const partSum = rowCents.reduce<number>((sum, cents) => sum + (cents ?? 0), 0);
  const remainder = totalCents !== null && allValid ? totalCents - partSum : null;
  const canApply = totalCents !== null && rows.length > 0 && allValid;

  function close() {
    if (closing) return;
    setClosing(true);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    closeTimer.current = setTimeout(onClose, reduced ? CLOSE_MS_REDUCED : CLOSE_MS);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      close();
    }
  }

  function updateRow(key: number, patch: Partial<PartRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function apply() {
    if (!canApply || totalCents === null) return;
    const input: TransactionInput = {
      ...toInput(tx),
      totalCents,
      lines: [
        { id: restLine?.id, categoryId: restCategoryId, expression: null, linkedLineId: null },
        ...rows.map((row) => {
          const base = { id: row.lineId, categoryId: row.categoryId, linkedLineId: row.linkedLineId };
          if (row.linkedLineId !== null) return { ...base, expression: null };
          const parsed = parseAmountInput(row.amountText);
          return {
            ...base,
            amountCents: parsed.expression !== null ? undefined : parsed.cents,
            expression: parsed.expression,
          };
        }),
      ],
    };
    onApply({ type: 'update', id: tx.id, input });
  }

  function dissolve() {
    if (totalCents === null) return;
    onApply({
      type: 'update',
      id: tx.id,
      input: {
        ...toInput(tx),
        totalCents: null,
        lines: [{ id: restLine?.id, categoryId: restCategoryId, amountCents: totalCents, expression: null, linkedLineId: null }],
      },
    });
  }

  function pickCategory(target: Picker, choice: Choice) {
    if (target === 'rest') setRestCategoryId(choice.id);
    else if (target !== null) updateRow(target, { categoryId: choice.id });
    setPicker(null);
  }

  function linkTo(key: number, target: Transaction) {
    const line = target.lines[0];
    if (line === undefined) return;
    updateRow(key, { linkedLineId: line.id, amountText: formatCents(-line.amountCents) });
    setSearchKey(null);
    setQuery('');
    setHits([]);
  }

  function openSearch(key: number) {
    setSearchKey(key);
    setQuery('');
    setHits([]);
  }

  function renderPicker(target: Picker, categoryId: number | null) {
    if (picker !== target) return null;
    return (
      <div className="split-popover">
        <ChoiceEditor
          choices={choices}
          initial={categoryPath(categoryId, lookups.categories)}
          preselect
          onPick={(choice) => pickCategory(target, choice)}
          onCancel={() => setPicker(null)}
        />
      </div>
    );
  }

  const restLabel = categoryPath(restCategoryId, lookups.categories) || t('ledger.missingCategory');

  return (
    <div
      role="dialog"
      aria-label={t('split.title')}
      className={closing ? 'split-panel closing' : 'split-panel'}
      onKeyDown={onKeyDown}
    >
      <h2 className="split-heading">{t('split.title')}</h2>

      <label className="split-total">
        <span>{t('split.total')}</span>
        <input
          ref={totalRef}
          type="text"
          value={total}
          aria-invalid={totalCents === null}
          onChange={(event) => setTotal(event.target.value)}
        />
      </label>
      {totalCents === null && <div className="split-error">{t('ledger.error.amount')}</div>}

      <div className="split-rows">
        <div className="split-row split-rest">
          <button type="button" className="split-cat" onClick={() => setPicker('rest')}>{restLabel}</button>
          <span className="split-rest-text">
            {t('split.remainder', { amount: remainder === null ? '–' : formatCents(remainder) })}
          </span>
        </div>
        {renderPicker('rest', restCategoryId)}

        {rows.map((row, index) => {
          const linked = row.linkedLineId !== null;
          const cents = rowCents[index] ?? null;
          const label = categoryPath(row.categoryId, lookups.categories) || t('ledger.missingCategory');
          return (
            <div key={row.key} className="split-part">
              <div className="split-row">
                <button type="button" className="split-cat" onClick={() => setPicker(row.key)}>{label}</button>
                <input
                  type="text"
                  aria-label={t('ledger.col.amount')}
                  className="split-amount"
                  value={row.amountText}
                  disabled={linked}
                  aria-invalid={cents === null}
                  onChange={(event) => updateRow(row.key, { amountText: event.target.value })}
                />
                {linked ? (
                  <button type="button" onClick={() => updateRow(row.key, { linkedLineId: null })}>
                    {t('split.unlink')}
                  </button>
                ) : (
                  <button type="button" onClick={() => openSearch(row.key)}>{t('split.link')}</button>
                )}
                <button
                  type="button"
                  onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))}
                >
                  {t('split.remove')}
                </button>
              </div>
              {cents === null && row.amountText.trim() !== '' && (
                <div className="split-error">{t('ledger.error.amount')}</div>
              )}
              {renderPicker(row.key, row.categoryId)}
              {searchKey === row.key && (
                <div className="split-search">
                  <input
                    type="text"
                    autoFocus
                    placeholder={t('split.linkSearch')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <ul className="split-hits">
                    {hits.map((hit) => (
                      <li key={hit.id}>
                        <button type="button" onClick={() => linkTo(row.key, hit)}>
                          {`${formatDate(hit.date)} · ${hit.text} · ${formatCents(hit.lines[0]?.amountCents ?? 0)}`}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {rows.length === 0 && <div className="split-error">{t('split.needPart')}</div>}
      <button
        type="button"
        className="split-add"
        onClick={() => {
          const key = nextKey.current++;
          setRows((current) => [...current, { key, categoryId: null, amountText: '', linkedLineId: null }]);
        }}
      >
        {t('split.add')}
      </button>

      <div className="split-actions">
        {tx.totalCents !== null && (
          <button type="button" className="btn" onClick={dissolve} disabled={totalCents === null}>{t('split.dissolve')}</button>
        )}
        <button type="button" className="btn" onClick={close}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" onClick={apply} disabled={!canApply}>{t('split.apply')}</button>
      </div>
    </div>
  );
}
