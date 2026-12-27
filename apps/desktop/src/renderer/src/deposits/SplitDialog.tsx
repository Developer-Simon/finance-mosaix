import { useEffect, useMemo, useRef, useState } from 'react';
import type { Deposit, InterestMode, SplitBooking, SplitInput, SplitPreview } from '@mosaix/core';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import type { DepositsApi } from '../api/deposits';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { formatDate, monthLabel } from './format';
import { type DepositForm, emptyForm, nextName } from './formModel';
import { type SplitRow, canSplit, partsOf } from './splitModel';

/** Nach dem letzten Tastendruck wartet die Vorschau so lange. */
const DEBOUNCE_MS = 200;

export interface SplitDialogProps {
  api: DepositsApi;
  deposit: Deposit;
  /** Der Monat, zu dem der Stand gilt. */
  month: string;
  /** Heute als „YYYY-MM-DD“, für neue Zeilen. */
  today: string;
  /** Namen aller Festgelder im Bericht, für „Name 2“ bei neuen Zeilen. */
  names: readonly string[];
  /** Teilt auf; wirft bei Ablehnung, dann bleibt der Dialog offen und zeigt die Meldung. */
  onSplit(input: SplitInput & { shares: Record<string, number[]> }): Promise<void>;
  onClose(): void;
}

/** Anzeige eines Buchungsanteils: leer für 0, sonst als Betrag. */
const shareInput = (cents: number): string => (cents === 0 ? '' : formatCents(cents));

/** Anteil aus der Eingabe in Cent; NaN, wenn die Eingabe kein Betrag ist. */
function shareOf(text: string): number {
  if (text.trim() === '') return 0;
  try {
    return parseAmountInput(text).cents;
  } catch {
    return Number.NaN;
  }
}

/** Dialog „Aufteilen“: ein Festgeld in mehrere Verträge, mit Vorschau der Summen und der Buchungsanteile. */
export function SplitDialog({ api, deposit, month, today, names, onSplit, onClose }: SplitDialogProps) {
  useLocale();
  const nextId = useRef(3);
  const [rows, setRows] = useState<SplitRow[]>(() => [
    { id: 1, form: emptyForm(today) },
    { id: 2, form: emptyForm(today) },
  ]);
  const [keepRest, setKeepRest] = useState(true);
  const [preview, setPreview] = useState<SplitPreview | null>(null);
  // Anteile als Text je Buchung; die Zahlen rechnet `editedBookings` daraus.
  const [shareText, setShareText] = useState<Record<number, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);
  // Jede Vorschau bekommt eine Nummer; nur die Antwort der neuesten wird übernommen.
  const seq = useRef(0);
  // Der Rest, für den das Häkchen zuletzt automatisch gesetzt wurde.
  const lastRest = useRef<number | null>(null);

  const parts = useMemo(() => partsOf(rows), [rows]);
  const key = parts === null ? null : JSON.stringify({ parts, keepRest });

  useEffect(() => {
    if (parts === null) {
      seq.current += 1;
      setPreview(null);
      return;
    }
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      api.splitPreview(deposit.id, { month, parts, keepRest }).then(
        (p) => {
          if (mine !== seq.current) return;
          setError(null);
          setPreview(p);
          setShareText((prev) => Object.fromEntries(p.bookings.map((b) => {
            const current = prev[b.transactionId];
            const keep = current !== undefined && current.length === b.shares.length;
            return [b.transactionId, keep ? current : b.shares.map(shareInput)];
          })));
          // Bleibt ein neuer Rest, ist das Häkchen gesetzt; ein bewusst entferntes Häkchen bleibt bei gleichem Rest.
          if (p.restCents > 0 && p.restCents !== lastRest.current) setKeepRest(true);
          lastRest.current = p.restCents;
        },
        (err: unknown) => {
          if (mine !== seq.current) return;
          setError(errorText(err));
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // Nur die Eingaben lösen eine neue Vorschau aus; `key` fasst sie zusammen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, api, deposit.id, month]);

  const update = (id: number, patch: Partial<DepositForm>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, form: { ...r.form, ...patch } } : r)));
  };

  /** Neue Zeile: Beginn und Laufzeit der vorigen, der Name ist frei. */
  const addRow = () => {
    setRows((rs) => {
      const last = rs[rs.length - 1]!.form;
      const taken = [...names, ...rs.map((r) => r.form.name)];
      const form: DepositForm = { ...emptyForm(today), name: nextName(deposit.name, taken), start: last.start, months: last.months };
      return [...rs, { id: nextId.current++, form }];
    });
  };

  const restKept = preview !== null && keepRest && preview.restCents > 0;
  const restName = deposit.name;
  const slotNames = [...(parts ?? []).map((p) => p.name), ...(restKept ? [restName] : [])];

  const setShare = (transactionId: number, index: number, value: string) => {
    setShareText((prev) => {
      const next = [...(prev[transactionId] ?? [])];
      next[index] = value;
      return { ...prev, [transactionId]: next };
    });
  };

  const editedBookings: SplitBooking[] = (preview?.bookings ?? []).map((b) => ({
    ...b,
    shares: (shareText[b.transactionId] ?? b.shares.map(shareInput)).map(shareOf),
  }));
  const view: SplitPreview | null = preview === null ? null : { ...preview, bookings: editedBookings };
  const ok = canSplit(view, parts, keepRest);

  const submit = async () => {
    if (!ok || parts === null || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSplit({
        month,
        parts,
        keepRest,
        shares: Object.fromEntries(editedBookings.map((b) => [String(b.transactionId), b.shares])),
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  // Zinsarten in der Reihenfolge des Entwurfs; in der Funktion, damit ein Sprachwechsel greift.
  const modes: MenuChoice<InterestMode>[] = [
    { value: 'end', label: t('deposits.mode.end') },
    { value: 'compound', label: t('deposits.mode.compound') },
    { value: 'payout', label: t('deposits.mode.payout') },
  ];
  const title = t('deposits.split.title', { name: deposit.name });

  return (
    <Modal open onClose={onClose} label={title} className="dep-dialog">
      <DialogHead icon="deposits" title={title} />
      <form
        className="dep-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {rows.map((row) => (
          <div key={row.id} className="wide dep-split-row" role="group" aria-label={row.form.name || t('deposits.dlg.name')}>
            <label className="wide">
              {t('deposits.dlg.name')}
              <input value={row.form.name} onChange={(e) => update(row.id, { name: e.target.value })} />
            </label>
            <label>
              {t('deposits.dlg.amount')}
              <input inputMode="decimal" value={row.form.amount} onChange={(e) => update(row.id, { amount: e.target.value })} />
            </label>
            <label>
              {t('deposits.dlg.rate')}
              <input inputMode="decimal" value={row.form.rate} onChange={(e) => update(row.id, { rate: e.target.value })} />
            </label>
            <label>
              {t('deposits.dlg.start')}
              <input type="date" value={row.form.start} onChange={(e) => update(row.id, { start: e.target.value })} />
            </label>
            <label>
              {t('deposits.dlg.months')}
              <input inputMode="numeric" value={row.form.months} onChange={(e) => update(row.id, { months: e.target.value })} />
            </label>
            <SelectMenu<InterestMode>
              label={t('deposits.dlg.mode')}
              className="stacked fill"
              value={row.form.mode}
              choices={modes}
              onChange={(mode) => update(row.id, { mode })}
            />
          </div>
        ))}

        <div className="wide">
          <button type="button" className="btn with-icon" onClick={addRow}>{t('deposits.split.add')}</button>
        </div>

        {view !== null && (
          <p className="wide num">
            {t('deposits.split.sum', { value: formatEuro(view.partsCents), rest: formatEuro(view.restCents) })}
          </p>
        )}
        {view !== null && view.restCents < 0 && (
          <p className="wide dep-sub">{t('deposits.split.over', { value: formatEuro(-view.restCents) })}</p>
        )}
        {view !== null && view.deviations.length > 0 && (
          <div className="wide">
            <p className="dep-sub">{t('deposits.split.deviations')}</p>
            <ul className="dep-split-list">
              {view.deviations.map((d) => (
                <li key={d.month} className="num">
                  {`${monthLabel(d.month)}: ${formatEuro(d.oldCents)} → ${formatEuro(d.newCents)}`}
                </li>
              ))}
            </ul>
          </div>
        )}

        <label className="wide dep-check">
          <input type="checkbox" checked={keepRest} onChange={(e) => setKeepRest(e.target.checked)} />
          {t('deposits.split.keepRest', { name: restName })}
        </label>

        {view !== null && view.bookings.length > 0 && (
          <div className="wide dep-split-bookings">
            {view.bookings.map((b) => (
              <div key={b.transactionId} className="dep-split-booking">
                <div className="dep-sub">
                  {`${formatDate(b.date)} · ${b.text} `}
                  <span className="num">{formatEuro(b.cents)}</span>
                </div>
                <div className="dep-share">
                  {slotNames.map((name, i) => (
                    <label key={`${b.transactionId}-${i}`} className="dep-share-field">
                      <span>{name}</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={shareText[b.transactionId]?.[i] ?? ''}
                        onChange={(e) => setShare(b.transactionId, i, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}

        <div className="dep-foot wide">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={!ok || busy}>{t('deposits.split.confirm')}</button>
        </div>
      </form>
    </Modal>
  );
}
