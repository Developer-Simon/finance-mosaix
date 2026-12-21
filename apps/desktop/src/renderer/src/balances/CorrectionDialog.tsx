import { useEffect, useState } from 'react';
import type { BalanceGroup, CategoryNode } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { getLocale, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { dialogErrorText } from './errorText';

export interface CorrectionDialogProps {
  api: BalancesApi;
  ledger: LedgerApi;
  month: string;
  group: BalanceGroup;
  /** null, wenn keine Vorgabe-Kategorie gesetzt ist. */
  correctionCategoryId: number | null;
  onClose(): void;
  onChanged(): void;
}

/** Auswahlwert für „Korrektur (neu, neutral)“, also categoryId null. Kategorie-Ids sind immer positiv. */
const NEUTRAL = 0;

/** Dialog „Abgleichen“: schließt die Differenz eines Kontos mit einer Korrektur am Monatsletzten. */
export function CorrectionDialog({ api, ledger, month, group, correctionCategoryId, onClose, onChanged }: CorrectionDialogProps) {
  useLocale();
  const open = group.correction;
  const diff = group.diffCents ?? 0;
  // Bei offener Korrektur steht im Dialog der neue Gesamtbetrag, sonst die Differenz.
  const newCents = open ? open.cents + diff : diff;

  const [text, setText] = useState(open?.text ?? t('balances.correction.defaultText'));
  const [categoryId, setCategoryId] = useState<number>(open ? (open.categoryId ?? NEUTRAL) : (correctionCategoryId ?? NEUTRAL));
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    ledger.categories()
      .then((nodes) => {
        if (alive) setCategories(nodes);
      })
      .catch((err: unknown) => {
        if (alive) setError(dialogErrorText(err));
      });
    return () => {
      alive = false;
    };
  }, [ledger]);

  const choices: MenuChoice<number>[] = [{ value: NEUTRAL, label: t('balances.correction.newCategory') }];
  for (const node of categories) {
    choices.push({ value: node.id, label: node.name });
    for (const child of node.children) choices.push({ value: child.id, label: child.name, indent: true });
  }

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.correct(month, {
        accountId: group.accountId,
        text: text.trim(),
        categoryId: categoryId === NEUTRAL ? null : categoryId,
      });
      onChanged();
      onClose();
    } catch (err) {
      setError(dialogErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={open ? t('balances.correction.adjust') : t('balances.reconcile')} className="balances-dialog">
      <h2>{open ? t('balances.correction.adjust') : t('balances.reconcile')}</h2>
      <dl className="balances-fixed">
        <dt>{t('balances.correction.account')}</dt>
        <dd>{group.name}</dd>
        <dt>{t('balances.correction.date')}</dt>
        <dd>{monthEnd(month)}</dd>
        <dt>{open ? t('balances.correction.newAmount') : t('balances.correction.amount')}</dt>
        <dd className="num">{formatEuro(newCents)}</dd>
      </dl>
      <div className="field">
        <label htmlFor="balances-correction-text">{t('balances.correction.text')}</label>
        <input id="balances-correction-text" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="field">
        <SelectMenu
          label={t('balances.correction.category')}
          value={categoryId}
          choices={choices}
          onChange={(value) => setCategoryId(value)}
        />
      </div>
      {open && newCents === 0 && <p className="hint">{t('balances.correction.deleted')}</p>}
      {error !== null && <p className="hint warn" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={busy || text.trim() === ''} onClick={() => void submit()}>
          {open ? t('common.save') : t('balances.correction.submit')}
        </button>
      </div>
    </Modal>
  );
}

/** Letzter Tag des Monats als Datum in der aktiven Sprache, z. B. „30.06.2026“. */
function monthEnd(month: string): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(year, index, 0));
  return new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
  }).format(last);
}
