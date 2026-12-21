import { useEffect, useState } from 'react';
import type { BalanceGroup, CategoryNode } from '@mosaix/core';
import type { BalancesApi } from '../api/balances';
import type { LedgerApi } from '../api/ledger';
import { getLocale, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Icon } from '../shell/icons';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { Modal } from '../ui/Modal';
import { DialogHead } from './DialogHead';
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

  const title = open ? t('balances.correction.adjust') : t('balances.reconcile');
  const tone = newCents === 0 ? 'zero' : newCents > 0 ? 'plus' : 'minus';

  return (
    <Modal open onClose={onClose} label={title} className="balances-dialog">
      <DialogHead
        icon="wand"
        title={title}
        subtitle={open ? t('balances.correction.adjustSubtitle') : t('balances.correction.subtitle')}
      />
      <div className={`dlg-hero ${tone}`}>
        <span className="dlg-hero-label">{open ? t('balances.correction.newAmount') : t('balances.correction.amount')}</span>
        <strong className="dlg-hero-amount"><AnimatedNumber value={newCents} format={formatEuro} /></strong>
        <div className="dlg-hero-meta">
          <span className="dlg-chip"><Icon name="bank" />{group.name}</span>
          <span className="dlg-chip"><Icon name="calendar" />{monthEnd(month)}</span>
        </div>
      </div>
      <div className="field">
        <label htmlFor="balances-correction-text">{t('balances.correction.text')}</label>
        <input id="balances-correction-text" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="field">
        <SelectMenu
          label={t('balances.correction.category')}
          className="stacked fill"
          value={categoryId}
          choices={choices}
          onChange={(value) => setCategoryId(value)}
        />
      </div>
      {open && newCents === 0 && <p className="dlg-note"><Icon name="info" />{t('balances.correction.deleted')}</p>}
      {error !== null && <p className="dlg-note warn" role="alert"><Icon name="alert" />{error}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={busy || text.trim() === ''} onClick={() => void submit()}>
          <Icon name="check" />{open ? t('common.save') : t('balances.correction.submit')}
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
