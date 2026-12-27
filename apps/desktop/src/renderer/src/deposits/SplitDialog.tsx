import { useEffect, useMemo, useRef, useState } from 'react';
import type { Deposit, InterestMode, SplitBooking, SplitInput, SplitPreview } from '@mosaix/core';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import type { DepositsApi } from '../api/deposits';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { Segmented } from '../ui/Segmented';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { formatDate, monthLabel } from './format';
import { type DepositForm, emptyForm, formOf, nextName, withKind } from './formModel';
import { type SplitRow, canSplit, isRest, remainderOf, splitOf, withRest } from './splitModel';

/** Nach dem letzten Tastendruck wartet die Vorschau so lange. */
const DEBOUNCE_MS = 200;

export interface SplitDialogProps {
  api: DepositsApi;
  deposit: Deposit;
  /** Der Monat, zu dem der Stand gilt. */
  month: string;
  /** Stand des Festgelds in diesem Monat; die erste Zeile bekommt davon, was die anderen übrig lassen. */
  standCents: number;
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
export function SplitDialog({ api, deposit, month, standCents, today, names, onSplit, onClose }: SplitDialogProps) {
  useLocale();
  const nextId = useRef(3);
  // Die erste Zeile ist das bisherige Festgeld, die zweite ein neuer Vertrag mit dessen Beginn und Laufzeit.
  const [rows, setRows] = useState<SplitRow[]>(() => {
    const current = formOf(deposit);
    const kind = current.kind ?? 'fixed';
    const second = deposit.terms === null ? emptyForm(today) : { ...emptyForm(today), start: current.start, months: current.months, mode: current.mode };
    return [{ id: 1, form: current }, { id: 2, form: withKind(second, kind) }];
  });
  // Solange der Betrag der ersten Zeile nicht selbst getippt ist, folgt er dem Stand.
  const [typed, setTyped] = useState(false);
  // Die Zeile, die den Rest bekommt; null: er bleibt, wie er ist.
  const [restTo, setRestTo] = useState<number | null>(null);
  const [preview, setPreview] = useState<SplitPreview | null>(null);
  // Anteile als Text je Buchung; die Zahlen rechnet `editedBookings` daraus.
  const [shareText, setShareText] = useState<Record<number, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);
  // Jede Vorschau bekommt eine Nummer; nur die Antwort der neuesten wird übernommen.
  const seq = useRef(0);

  // Die Zeilen, wie sie gelten: beim Festgeld bekommt die erste den Betrag, den die anderen übrig lassen.
  const shown = useMemo(() => {
    const [first, ...others] = rows;
    if (first === undefined || first.form.kind === 'plan' || (typed && !isRest(first.form))) return rows;
    const left = remainderOf(standCents, others);
    return [{ ...first, form: { ...first.form, amount: left > 0 ? formatCents(left) : '' } }, ...others];
  }, [rows, typed, standCents]);
  // Der Rest ist, was auf keinem Vertrag steht. Zuordnen lohnt erst, wenn zwei Verträge zur Wahl stehen.
  const firstRow = shown[0]!;
  const firstIsRest = isRest(firstRow.form) && firstRow.form.name.trim() === deposit.name;
  const targets = firstIsRest ? shown.slice(1) : shown;
  const leftover = remainderOf(standCents, targets);
  const offerRest = leftover > 0 && targets.length >= 2 && targets.some((r) => r.form.amount.trim() !== '');
  const target = offerRest ? targets.find((r) => r.id === restTo) : undefined;
  const split = splitOf(target === undefined ? shown : withRest(shown, target.id, leftover), deposit.name);
  const parts = split === null || split.parts.length === 0 ? null : split.parts;
  const rest = split?.rest ?? false;
  const key = parts === null ? null : JSON.stringify({ parts, rest });

  useEffect(() => {
    if (parts === null) {
      seq.current += 1;
      setPreview(null);
      return;
    }
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      api.splitPreview(deposit.id, { month, parts, keepRest: rest }).then(
        (p) => {
          if (mine !== seq.current) return;
          setError(null);
          setPreview(p);
          setShareText((prev) => Object.fromEntries(p.bookings.map((b) => {
            const current = prev[b.transactionId];
            const keep = current !== undefined && current.length === b.shares.length;
            return [b.transactionId, keep ? current : b.shares.map(shareInput)];
          })));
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
    if (id === 1 && patch.amount !== undefined) setTyped(true);
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, form: { ...r.form, ...patch } } : r)));
  };

  const removeRow = (id: number) => setRows((rs) => rs.filter((r) => r.id !== id));

  const setKind = (id: number, kind: 'fixed' | 'plan') => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, form: withKind(r.form, kind) } : r)));
  };

  /** Neue Zeile: Art, Beginn und Laufzeit der vorigen, der Name ist frei. */
  const addRow = () => {
    setRows((rs) => {
      const last = rs[rs.length - 1]!.form;
      const taken = [...names, ...rs.map((r) => r.form.name)];
      const form = withKind({ ...emptyForm(today), name: nextName(deposit.name, taken), start: last.start, months: last.months }, last.kind ?? 'fixed');
      return [...rs, { id: nextId.current++, form }];
    });
  };

  const keepRest = rest && preview !== null && preview.restCents > 0;
  const restName = deposit.name;
  const slotNames = [...(parts ?? []).map((p) => p.name), ...(keepRest ? [restName] : [])];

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
  const heading = (index: number): string => (index === 0 ? t('deposits.split.current') : t('deposits.split.contract', { n: index + 1 }));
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
        {shown.map((row, index) => {
          const plan = row.form.kind === 'plan';
          return (
            <div key={row.id} className={`wide dep-split-row${row.id > 2 ? ' added' : ''}`} role="group" aria-label={heading(index)}>
              <div className="wide dep-split-head">
                <h3>{heading(index)}</h3>
                {index > 1 && (
                  <button type="button" className="btn" onClick={() => removeRow(row.id)}>{t('deposits.split.remove')}</button>
                )}
              </div>
              <div className="wide dep-kind">
                <Segmented<'fixed' | 'plan'>
                  label={t('deposits.dlg.kind')}
                  value={row.form.kind ?? 'fixed'}
                  choices={[{ value: 'fixed', label: t('deposits.kind.fixed') }, { value: 'plan', label: t('deposits.kind.plan') }]}
                  onChange={(kind) => setKind(row.id, kind)}
                />
              </div>
              <label className="wide">
                {t('deposits.dlg.name')}
                <input value={row.form.name} onChange={(e) => update(row.id, { name: e.target.value })} />
              </label>
              {plan && (
                <>
                  <label>
                    {t('deposits.dlg.saving')}
                    <input inputMode="decimal" value={row.form.saving ?? ''} onChange={(e) => update(row.id, { saving: e.target.value })} />
                  </label>
                  <SelectMenu<'1' | '3' | '12'>
                    label={t('deposits.dlg.every')}
                    className="stacked fill"
                    value={row.form.every ?? '1'}
                    choices={(['1', '3', '12'] as const).map((value) => ({ value, label: t(`deposits.every.${value}`) }))}
                    onChange={(every) => update(row.id, { every })}
                  />
                </>
              )}
              <label>
                {t(plan ? 'deposits.dlg.startCapital' : 'deposits.dlg.amount')}
                <input inputMode="decimal" value={index === 0 && firstIsRest && target !== undefined ? '' : row.form.amount} onChange={(e) => update(row.id, { amount: e.target.value })} />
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
                {t(plan ? 'deposits.dlg.monthsOptional' : 'deposits.dlg.months')}
                <input inputMode="numeric" value={row.form.months} onChange={(e) => update(row.id, { months: e.target.value })} />
              </label>
              {row.id === target?.id && (
                <p className="dep-sub wide">{t('deposits.split.withRest', { value: formatEuro(leftover) })}</p>
              )}
              {index === 0 && target === undefined && isRest(row.form) && (
                <p className="dep-sub wide">{t('deposits.split.restHint')}</p>
              )}
              {plan ? (
                <p className="dep-sub wide">{t('deposits.planNote')}</p>
              ) : (
                <SelectMenu<InterestMode>
                  label={t('deposits.dlg.mode')}
                  className="stacked fill"
                  value={row.form.mode}
                  choices={modes}
                  onChange={(mode) => update(row.id, { mode })}
                />
              )}
            </div>
          );
        })}

        <div className="wide">
          <button type="button" className="btn with-icon" onClick={addRow}>{t('deposits.split.add')}</button>
        </div>

        {offerRest && (
          <div className="wide dep-rest">
            <span className="dep-sub">{t('deposits.split.restLabel', { value: formatEuro(leftover) })}</span>
            <Segmented<string>
              label={t('deposits.split.restLabel', { value: formatEuro(leftover) })}
              value={target === undefined ? '' : String(target.id)}
              choices={[
                { value: '', label: t(firstIsRest ? 'deposits.split.restStays' : 'deposits.split.restOpen') },
                ...shown.flatMap((row, index) => (targets.includes(row) ? [{ value: String(row.id), label: row.form.name.trim() || heading(index) }] : [])),
              ]}
              onChange={(value) => setRestTo(value === '' ? null : Number(value))}
            />
          </div>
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

        <div className="wide dep-split-foot">
          {view !== null && (
            <p className="dep-split-total num" role="status">
              {t('deposits.split.sum', { value: formatEuro(view.partsCents), rest: formatEuro(view.restCents) })}
            </p>
          )}
          {view !== null && !rest && view.restCents > 0 && (
            <p className="dep-split-total dep-sub">{t('deposits.split.open', { value: formatEuro(view.restCents) })}</p>
          )}
          <div className="dep-foot">
            <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="submit" className="btn primary" disabled={!ok || busy}>{t('deposits.split.confirm')}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
