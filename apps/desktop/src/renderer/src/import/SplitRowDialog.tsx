import { useRef, useState } from 'react';
import type { CategoryNode } from '@mosaix/core';
import type { SplitPart } from '@mosaix/core/import';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import { DialogHead } from '../balances/DialogHead';
import { t, useLocale } from '../i18n';
import { categoryPath } from '../ledger/listModel';
import { Modal } from '../ui/Modal';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';

/** Kategorie eines Teils: 'row' = Kategorie der Zeile, 'none' = ohne Kategorie, sonst eine Kategorie-ID. */
type PartCategory = number | 'row' | 'none';

interface Draft {
  key: number;
  amount: string;
  text: string;
  category: PartCategory;
}

export interface SplitRowDialogProps {
  cents: number;
  text: string;
  categoryId: number | null;
  categories: CategoryNode[];
  /** Bisherige Teile; undefined, wenn die Zeile noch nicht aufgeteilt ist. */
  initial: SplitPart[] | undefined;
  /** undefined = nicht mehr teilen. */
  onSave(parts: SplitPart[] | undefined): void;
  onClose(): void;
}

/** Betrag in Cent; null, wenn die Eingabe leer oder kein gültiger Betrag ist. */
function centsOf(text: string): number | null {
  if (text.trim() === '') return null;
  try {
    return parseAmountInput(text).cents;
  } catch {
    return null;
  }
}

/** Teile für die Übergabe: ungültige Beträge werden hier nicht geprüft, die Schaltfläche ist dann gesperrt. */
function partsOf(drafts: Draft[]): SplitPart[] {
  return drafts.map((d) => {
    const part: SplitPart = { cents: centsOf(d.amount) ?? 0, text: d.text };
    if (d.category === 'none') part.categoryId = null;
    else if (d.category !== 'row') part.categoryId = d.category;
    return part;
  });
}

/** Dialog „Zeile aufteilen“: verteilt den Betrag einer Excel-Zeile auf mehrere Buchungen. */
export function SplitRowDialog({ cents, text, categories, initial, onSave, onClose }: SplitRowDialogProps) {
  useLocale();
  const nextKey = useRef(0);
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const start = (amount: string, partText: string, category: PartCategory): Draft => ({ key: nextKey.current++, amount, text: partText, category });
    if (initial !== undefined) {
      return initial.map((p) => start(formatCents(p.cents), p.text, p.categoryId === undefined ? 'row' : p.categoryId === null ? 'none' : p.categoryId));
    }
    return [start(formatCents(cents), text, 'row'), start('', text, 'row')];
  });

  const update = (key: number, patch: Partial<Draft>) => {
    setDrafts((rs) => rs.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  };

  const values = drafts.map((d) => centsOf(d.amount));
  const allValid = values.every((v) => v !== null && v !== 0);
  const rest = cents - values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  const ok = allValid && rest === 0;

  // Kategorien flach: jede Kategorie und ihre Unterkategorien, beschriftet mit dem Pfad.
  const categoryChoices: MenuChoice<number | 'row' | 'none'>[] = [
    { value: 'row', label: t('import.split.row') },
    { value: 'none', label: t('import.split.none') },
    ...categories.flatMap((node) => [node, ...node.children]).map((c) => ({ value: c.id, label: categoryPath(c.id, categories) })),
  ];

  const title = t('import.split.title');

  return (
    <Modal open onClose={onClose} label={title} className="dep-dialog">
      <DialogHead icon="split" title={title} />
      <div className="dep-form">
        {drafts.map((d, index) => (
          <div key={d.key} className="wide dep-split-row" role="group">
            <label>
              {t('import.split.amount', { n: index + 1 })}
              <input
                aria-label={t('import.split.amount', { n: index + 1 })}
                inputMode="decimal"
                value={d.amount}
                onChange={(e) => update(d.key, { amount: e.target.value })}
              />
            </label>
            <label className="wide">
              {t('import.split.text', { n: index + 1 })}
              <input
                aria-label={t('import.split.text', { n: index + 1 })}
                value={d.text}
                onChange={(e) => update(d.key, { text: e.target.value })}
              />
            </label>
            <SelectMenu<number | 'row' | 'none'>
              label={t('import.split.category')}
              className="stacked fill"
              value={d.category}
              choices={categoryChoices}
              onChange={(category) => update(d.key, { category })}
            />
          </div>
        ))}
        <div className="wide">
          <button
            type="button"
            className="btn"
            onClick={() => setDrafts((rs) => [...rs, { key: nextKey.current++, amount: '', text, category: 'row' }])}
          >
            {t('import.split.add')}
          </button>
        </div>
        {rest !== 0 && <p className="wide dep-sub">{t('import.split.rest', { amount: formatCents(rest) })}</p>}
      </div>
      <div className="actions">
        {initial !== undefined && (
          <button type="button" className="btn" onClick={() => onSave(undefined)}>{t('import.split.remove')}</button>
        )}
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={!ok} onClick={() => onSave(partsOf(drafts))}>
          {t('import.split.apply')}
        </button>
      </div>
    </Modal>
  );
}
