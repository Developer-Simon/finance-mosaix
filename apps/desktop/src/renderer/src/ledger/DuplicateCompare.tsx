import type { ReactNode } from 'react';
import { formatCents } from '@mosaix/core/money';
import type { DuplicateChoice, DuplicatePreview, Transaction } from '@mosaix/core';
import { t, type MessageKey } from '../i18n';
import { Icon } from '../shell/icons';
import { categoryPath, listCell, netCents, type Lookups } from './listModel';

type Side = DuplicatePreview['sides'][number];

function originLabel({ transaction, statement }: Side): string {
  const nr = transaction.excelNr;
  if (nr !== null) return t(statement ? 'ledger.dup.origin.both' : 'ledger.dup.origin.excel', { nr });
  return t(statement ? 'ledger.dup.origin.statement' : 'ledger.dup.origin.manual');
}

interface Field {
  name: 'date' | 'account' | 'amount' | 'text' | 'category' | 'split';
  /** Angaben, die diese Zeile gemeinsam setzt. */
  keys: (keyof DuplicateChoice)[];
  same: boolean;
  view(tx: Transaction): ReactNode;
}

function fieldsOf(preview: DuplicatePreview, lookups: Lookups): Field[] {
  const [a, b] = preview.sides.map((s) => s.transaction) as [Transaction, Transaction];
  const category = (id: number | null) => categoryPath(id, lookups.categories) || t('ledger.dup.empty');
  const lineKey = (tx: Transaction) => JSON.stringify(tx.lines.map((l) => [l.categoryId, l.amountCents]));
  const amount = (cents: number) => <span className="dup-amount">{formatCents(cents)}</span>;
  const split: Field = {
    name: 'split', keys: ['amount', 'category'], same: lineKey(a) === lineKey(b),
    view: (tx) => (
      <ul className="dup-lines">
        {tx.lines.map((l) => <li key={l.id}><span>{category(l.categoryId)}</span>{amount(l.amountCents)}</li>)}
      </ul>
    ),
  };
  const plain: Field[] = [
    { name: 'amount', keys: ['amount'], same: netCents(a) === netCents(b), view: (tx) => amount(netCents(tx)) },
    { name: 'category', keys: ['category'], same: a.lines[0]?.categoryId === b.lines[0]?.categoryId, view: (tx) => category(tx.lines[0]?.categoryId ?? null) },
  ];
  return [
    { name: 'date', keys: ['date'], same: a.date === b.date, view: (tx) => listCell(tx, 'date', lookups).display },
    { name: 'account', keys: ['account'], same: a.accountId === b.accountId, view: (tx) => listCell(tx, 'account', lookups).display },
    ...(preview.grouped ? [split] : plain),
    { name: 'text', keys: ['text'], same: a.text === b.text, view: (tx) => tx.text || t('ledger.dup.empty') },
  ];
}

/** Beide Buchungen nebeneinander. Abweichende Angaben sind wählbar, gleiche stehen einmal da. */
export function DuplicateCompare({ preview, choice, lookups, disabled, onChoice }: {
  preview: DuplicatePreview;
  choice: DuplicateChoice;
  lookups: Lookups;
  disabled: boolean;
  onChoice(choice: DuplicateChoice): void;
}) {
  if (preview.block !== null) {
    return <p className="dlg-note"><Icon name="alert" />{t(`ledger.dup.block.${preview.block}` as MessageKey)}</p>;
  }
  const fields = fieldsOf(preview, lookups);
  const locked = (field: Field) => preview.fixed !== null && field.keys.some((key) => key === 'amount' || key === 'category');
  return (
    <div className="dup-table">
      <div className="dup-row dup-origins">
        <span />
        {preview.sides.map((side) => <strong key={side.transaction.id}>{originLabel(side)}</strong>)}
      </div>
      {fields.map((field) => {
        const label = t(`ledger.dup.field.${field.name}` as MessageKey);
        if (field.same) {
          return (
            <div key={field.name} className="dup-row">
              <span className="dup-label">{label}</span>
              <div className="dup-same">{field.view(preview.sides[0]!.transaction)}</div>
            </div>
          );
        }
        return (
          <div key={field.name} className="dup-row" role="radiogroup" aria-label={label}>
            <span className="dup-label" aria-hidden="true">{label}</span>
            {preview.sides.map((side, index) => (
              <label key={side.transaction.id} className="dup-option">
                <input
                  type="radio"
                  name={`dup-${field.name}`}
                  checked={choice[field.keys[0]!] === index}
                  disabled={disabled || locked(field)}
                  onChange={() => onChoice({ ...choice, ...Object.fromEntries(field.keys.map((key) => [key, index])) })}
                />
                <span className="dup-value">{field.view(side.transaction)}</span>
                <span className="dup-check" aria-hidden="true"><Icon name="check" /></span>
              </label>
            ))}
          </div>
        );
      })}
      {preview.fixed !== null && fields.some((field) => locked(field) && !field.same) && (
        <p className="dlg-note"><Icon name="link" />{t(`ledger.dup.fixed.${preview.fixed.reason}` as MessageKey)}</p>
      )}
    </div>
  );
}
