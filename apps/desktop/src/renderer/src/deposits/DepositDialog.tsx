import { useRef, useState } from 'react';
import type { DepositTerms, InterestMode } from '@mosaix/core';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { Segmented } from '../ui/Segmented';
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
  const plan = form.kind === 'plan';
  const payout = !plan && form.mode === 'payout';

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
  const euro = (cents: number | null | undefined) => (cents == null ? dash : formatEuro(cents));
  const calc: [string, string][] = [
    [t('deposits.calc.maturity'), shown === null ? dash : shown.maturity === null ? t('deposits.openEnd') : formatDate(shown.maturity)],
    ...(plan ? [[t('deposits.calc.paid'), euro(shown?.paidCents)] as [string, string]] : []),
    [t('deposits.calc.interest'), euro(shown?.interestCents)],
    [payout ? t('deposits.calc.repayment') : t('deposits.calc.final'), euro(shown?.finalCents)],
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
        <div className="wide dep-kind">
          <Segmented<'fixed' | 'plan'>
            label={t('deposits.dlg.kind')}
            value={form.kind ?? 'fixed'}
            choices={[{ value: 'fixed', label: t('deposits.kind.fixed') }, { value: 'plan', label: t('deposits.kind.plan') }]}
            // Die vorausgefüllten 12 Monate gelten nur fürs Festgeld; ein Sparplan läuft ohne Angabe ohne Ende.
            onChange={(kind) => setForm((f) => ({
              ...f, kind, months: kind === 'plan' && f.months === '12' ? '' : kind === 'fixed' && f.months === '' ? '12' : f.months,
            }))}
          />
        </div>
        <label className="wide">
          {t('deposits.dlg.name')}
          <input value={form.name} onChange={(e) => set('name')(e.target.value)} autoFocus />
        </label>
        {plan && (
          <>
            <label>
              {t('deposits.dlg.saving')}
              <input inputMode="decimal" value={form.saving ?? ''} onChange={(e) => set('saving')(e.target.value)} />
            </label>
            <SelectMenu<'1' | '3' | '12'>
              label={t('deposits.dlg.every')}
              className="stacked fill"
              value={form.every ?? '1'}
              choices={(['1', '3', '12'] as const).map((value) => ({ value, label: t(`deposits.every.${value}`) }))}
              onChange={set('every')}
            />
          </>
        )}
        <label>
          {t(plan ? 'deposits.dlg.startCapital' : 'deposits.dlg.amount')}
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
          {t(plan ? 'deposits.dlg.monthsOptional' : 'deposits.dlg.months')}
          <input inputMode="numeric" value={form.months} onChange={(e) => set('months')(e.target.value)} />
        </label>
        {plan ? (
          <p className="dep-sub wide">{t('deposits.planNote')}</p>
        ) : (
          <div className="wide">
            <SelectMenu<InterestMode>
              label={t('deposits.dlg.mode')}
              className="stacked fill"
              value={form.mode}
              choices={modes}
              onChange={set('mode')}
            />
          </div>
        )}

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
