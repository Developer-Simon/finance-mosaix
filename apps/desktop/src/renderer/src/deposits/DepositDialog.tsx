import { useRef, useState } from 'react';
import type { DepositTerms, InterestMode } from '@mosaix/core';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { formatDate } from './format';
import { type DepositForm, parseForm, preview } from './formModel';

export interface DepositDialogProps {
  mode: 'create' | 'edit';
  initial: DepositForm;
  /** Ohne Vertragsdaten ist nur der Name gültig (Festgeld ohne Vertragsdaten bearbeiten). */
  allowNoTerms: boolean;
  /** Wirft bei Ablehnung; der Dialog bleibt dann offen und zeigt die Meldung. */
  onSubmit(value: { name: string; terms: DepositTerms | null }): Promise<void>;
  onClose(): void;
}

/** Dialog zum Anlegen und Bearbeiten eines Festgelds, mit Vorschau der Fälligkeit und des Endstands. */
export function DepositDialog({ mode, initial, allowNoTerms, onSubmit, onClose }: DepositDialogProps) {
  useLocale();
  const [form, setForm] = useState<DepositForm>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);

  const valid = parseForm(form, allowNoTerms);
  // Die Vorschau braucht nur die Vertragsfelder; der Name bleibt außen vor.
  const contract = parseForm({ ...form, name: 'x' }, false)?.terms ?? null;
  const shown = contract !== null ? preview(contract) : null;
  const payout = form.mode === 'payout';

  const set = <K extends keyof DepositForm>(key: K) => (value: DepositForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async () => {
    if (valid === null || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(valid);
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
  const title = mode === 'create' ? t('deposits.dlg.create') : t('deposits.dlg.edit');
  const dash = '–';
  const calc: [string, string][] = [
    [t('deposits.calc.maturity'), shown ? formatDate(shown.maturity) : dash],
    [t('deposits.calc.interest'), shown ? formatEuro(shown.interestCents) : dash],
    [payout ? t('deposits.calc.repayment') : t('deposits.calc.final'), shown ? formatEuro(shown.finalCents) : dash],
  ];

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
        <label className="wide">
          {t('deposits.dlg.name')}
          <input value={form.name} onChange={(e) => set('name')(e.target.value)} autoFocus />
        </label>
        <label>
          {t('deposits.dlg.amount')}
          <input inputMode="decimal" value={form.amount} onChange={(e) => set('amount')(e.target.value)} />
        </label>
        <label>
          {t('deposits.dlg.rate')}
          <input inputMode="decimal" value={form.rate} onChange={(e) => set('rate')(e.target.value)} />
        </label>
        <label>
          {t('deposits.dlg.start')}
          <input type="date" value={form.start} onChange={(e) => set('start')(e.target.value)} />
        </label>
        <label>
          {t('deposits.dlg.months')}
          <input inputMode="numeric" value={form.months} onChange={(e) => set('months')(e.target.value)} />
        </label>
        <div className="wide">
          <SelectMenu<InterestMode>
            label={t('deposits.dlg.mode')}
            className="stacked fill"
            value={form.mode}
            choices={modes}
            onChange={set('mode')}
          />
        </div>

        <div className="dep-calc wide">
          {calc.map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <b className="num">{value}</b>
            </div>
          ))}
        </div>

        {error !== null && <p className="dep-alert wide" role="alert">{error}</p>}

        <div className="dep-foot wide">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={valid === null || busy}>
            {mode === 'create' ? t('deposits.dlg.submit') : t('common.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
