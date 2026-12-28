import { useRef, useState } from 'react';
import type { PortfolioApi } from '../api/portfolio';
import { DialogHead } from '../balances/DialogHead';
import { formatDate } from '../deposits/format';
import { errorText, t, useLocale } from '../i18n';
import { Modal } from '../ui/Modal';
import { AmountParseError, parseAmountInput, parseDecimalInput } from '@mosaix/core/money';
import { unitPrice, valueOf } from '@mosaix/core/portfolio';
import { formatQuantity, inputDecimal } from './format';

type Detail = Awaited<ReturnType<PortfolioApi['detail']>>;
export type InvestAmount = { tradeId: number; amountCents: number };

export interface InvestDialogProps {
  detail: Detail;
  /** Wirft bei Ablehnung; der Dialog bleibt dann offen und zeigt die Meldung. */
  onSubmit(amounts: InvestAmount[]): Promise<void>;
  onClose(): void;
}

/** Eine Zeile je offenem Anfangsbestand. `perShare` und `total` rechnen sich gegenseitig aus. */
interface Row {
  tradeId: number;
  label: string;
  quantity: number;
  perShare: string;
  total: string;
}

/** Betrag in Cent. Leer oder ungültig ergibt null. */
function centsOf(text: string): number | null {
  try {
    return parseAmountInput(text).cents;
  } catch (error) {
    if (error instanceof AmountParseError) return null;
    throw error;
  }
}

/** Kurs je Stück in Millionstel Euro. Leer oder ungültig ergibt null. */
function microOf(text: string): number | null {
  try {
    return parseDecimalInput(text, 6).value;
  } catch (error) {
    if (error instanceof AmountParseError) return null;
    throw error;
  }
}

/**
 * Betrag einer Zeile: `'empty'` ohne Eingabe, `null` bei ungültiger Eingabe, sonst der Betrag in Cent.
 * Das Gesamtfeld trägt immer den Betrag, das Feld „je Stück“ rechnet nur mit.
 */
function cellAmount(row: Row): number | 'empty' | null {
  if (row.perShare.trim() === '' && row.total.trim() === '') return 'empty';
  const cents = centsOf(row.total);
  return cents !== null && cents > 0 ? cents : null;
}

/** Zeile nach einer Änderung des Kurses je Stück: das Gesamtfeld rechnet mit. */
function editPerShare(row: Row, text: string): Row {
  const micro = microOf(text);
  const total = micro !== null && micro > 0 ? inputDecimal(valueOf(row.quantity, micro), 2) : '';
  return { ...row, perShare: text, total };
}

/** Zeile nach einer Änderung des Gesamtbetrags: das Feld „je Stück“ rechnet mit. */
function editTotal(row: Row, text: string): Row {
  const cents = centsOf(text);
  const perShare = cents !== null && cents > 0 && row.quantity > 0 ? inputDecimal(unitPrice(cents, row.quantity), 6) : '';
  return { ...row, total: text, perShare };
}

/** Dialog „Invest nachtragen“: je offenem Anfangsbestand ein Betrag, gespeichert wird der gesamte Betrag. */
export function InvestDialog({ detail, onSubmit, onClose }: InvestDialogProps) {
  useLocale();
  const [rows, setRows] = useState<Row[]>(() => {
    const depotName = (depotId: number | null): string =>
      (depotId === null ? null : detail.depots.find((d) => d.depotId === depotId)?.name ?? null) ?? t('portfolio.form.noDepot');
    return detail.trades
      .filter((x) => x.kind === 'open' && x.amountCents === null)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((x) => ({
        tradeId: x.id,
        label: `${t('portfolio.invest.row', { depot: depotName(x.depotId), date: formatDate(x.date) })} · ${t('portfolio.invest.shares', { n: formatQuantity(x.quantity) })}`,
        quantity: x.quantity,
        perShare: '',
        total: '',
      }));
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);

  const cells = rows.map((row) => ({ row, amount: cellAmount(row) }));
  const filled = cells.filter((c) => c.amount !== 'empty');
  // Gültig heißt: mindestens eine Zeile ist ausgefüllt und keine ausgefüllte Zeile ist ungültig.
  const amounts: InvestAmount[] | null = filled.length > 0 && filled.every((c) => typeof c.amount === 'number')
    ? filled.map((c) => ({ tradeId: c.row.tradeId, amountCents: c.amount as number }))
    : null;

  const update = (index: number, change: (row: Row) => Row) => {
    setRows((list) => list.map((row, i) => (i === index ? change(row) : row)));
  };

  const submit = async () => {
    if (amounts === null || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(amounts);
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={t('portfolio.invest.add')} className="dep-dialog invest-dialog">
      <DialogHead icon="portfolio" title={t('portfolio.invest.add')} subtitle={detail.security.name} />
      <form
        className="dep-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {rows.map((row, index) => (
          <div className="pf-invest-row wide" key={row.tradeId}>
            <span className="pf-invest-head">{row.label}</span>
            <label>
              {t('portfolio.invest.perShare')}
              <input inputMode="decimal" value={row.perShare} onChange={(e) => update(index, (r) => editPerShare(r, e.target.value))} />
            </label>
            <label>
              {t('portfolio.invest.total')}
              <input inputMode="decimal" value={row.total} onChange={(e) => update(index, (r) => editTotal(r, e.target.value))} />
            </label>
          </div>
        ))}
        <p className="dep-sub wide">{t('portfolio.invest.hint')}</p>

        {error !== null && <p className="dep-alert wide" role="alert">{error}</p>}

        <div className="dep-foot wide">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={amounts === null || busy}>{t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
