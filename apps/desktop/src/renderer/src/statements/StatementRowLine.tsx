import { useState } from 'react';
import type { CategoryNode } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { BookingChoice, RowDecision, StatementPlan, StatementRow } from '@mosaix/core/statements';
import { ChoiceEditor, type Choice } from '../ledger/ChoiceEditor';
import { categoryPath } from '../ledger/listModel';
import { t } from '../i18n';
import { CategoryPill } from '../ui/CategoryPill';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { effective } from './rowsModel';

/** Wert der Buchungswahl im Auswahlmenü: „new“, „skip“, „link:<Id>“ oder „“ (offen). */
function bookingValue(booking: BookingChoice | null): string {
  if (booking === null) return '';
  if (typeof booking === 'string') return booking;
  return `link:${booking.link}`;
}

/** Alle Kategorien als Auswahl, Unterkategorien mit Pfad. */
function categoryChoices(categories: CategoryNode[]): Choice[] {
  return categories.flatMap((main) => [main, ...main.children]).map((c) => ({ id: c.id, label: categoryPath(c.id, categories) }));
}

/** Eine Zeile der Prüfung: Buchung, Übertrag, Text und Kategorie. */
export function StatementRowLine({ plan, row, decision, takenLinks, categories, edited, partyCount, onDecide, onApplyParty }: {
  plan: StatementPlan;
  row: StatementRow;
  decision: RowDecision | undefined;
  /** Buchung-Id → Schlüssel der Zeile, die sie gewählt hat. */
  takenLinks: Map<number, string>;
  categories: CategoryNode[];
  /** Text oder Kategorie wurden auf dieser Zeile geändert. */
  edited: boolean;
  /** Anzahl weiterer neu gebuchter Zeilen mit derselben Gegenpartei. */
  partyCount: number;
  onDecide(patch: RowDecision): void;
  onApplyParty(): void;
}) {
  const [picking, setPicking] = useState(false);
  const eff = effective(row, decision);
  const isNew = eff.booking === 'new';
  const isPair = eff.partner !== null;

  const bookingChoices: MenuChoice<string>[] = [
    { value: 'new', label: t('statements.row.new') },
    { value: 'skip', label: t('statements.row.skip') },
    ...row.candidates
      .filter((c) => {
        const owner = takenLinks.get(c.transactionId);
        return owner === undefined || owner === row.key;
      })
      .map((c): MenuChoice<string> => ({
        value: `link:${c.transactionId}`,
        label: c.excelNr !== null
          ? t('statements.row.link', { nr: c.excelNr, text: c.text })
          : t('statements.row.linkDate', { date: c.date, text: c.text }),
      })),
  ];
  if (eff.booking === null) {
    bookingChoices.unshift({ value: '', label: t('statements.row.open', { n: row.candidates.length }) });
  }

  const accountName = (iban: string) => plan.statements.find((s) => s.iban === iban)?.name ?? iban;
  const partnerOpen = eff.partner === null && row.open.includes('partner');
  const partnerChoices: MenuChoice<string>[] = [
    { value: 'none', label: t('statements.row.noTransfer') },
    ...row.partners.map((p): MenuChoice<string> => ({
      value: p.key,
      label: t('statements.row.transfer', { account: accountName(p.iban), date: p.date }),
    })),
  ];
  if (partnerOpen) partnerChoices.unshift({ value: '', label: t('statements.row.transferOpen') });

  const categoryLabel = eff.categoryId === null ? t('statements.review.noCategory') : categoryPath(eff.categoryId, categories);

  return (
    <li className={`statement-row${eff.open ? ' is-open' : ''}`}>
      <div className="statement-row-main">
        <span className="statement-period">{row.bookingDate}</span>
        <span className="statement-row-text">{eff.text}</span>
        <span className="statement-row-amount">{formatCents(row.cents)}</span>
        {row.previous === 'deleted' && <span className="chip none">{t('statements.row.deleted')}</span>}
        {row.previous === 'skipped' && <span className="chip none">{t('statements.row.skipped')}</span>}
      </div>
      <div className="statement-row-controls">
        <SelectMenu
          label={t('statements.row.column.booking')}
          hideLabel
          value={bookingValue(eff.booking)}
          choices={bookingChoices}
          onChange={(value) => {
            if (value === '') return;
            if (value === 'new' || value === 'skip') onDecide({ booking: value });
            else onDecide({ booking: { link: Number(value.slice(5)) } });
          }}
        />
        {row.partners.length > 0 && (
          <SelectMenu
            label={t('statements.row.column.transfer')}
            hideLabel
            value={eff.partner ?? (partnerOpen ? '' : 'none')}
            choices={partnerChoices}
            onChange={(value) => {
              if (value === '') return;
              onDecide({ partner: value === 'none' ? null : value });
            }}
          />
        )}
        {row.partners.length === 0 && row.ownTransfer && eff.partner === null && (
          <span className="statement-period">{t('statements.row.transferNoPartner')}</span>
        )}
        {isNew ? (
          <>
            <input
              type="text"
              className="cat-input"
              aria-label={t('statements.row.text')}
              value={eff.text}
              onChange={(event) => onDecide({ text: event.target.value })}
            />
            <div className="import-target">
              <button type="button" className="btn" aria-label={t('statements.row.category')} onClick={() => setPicking((p) => !p)}>
                <CategoryPill categoryId={eff.categoryId} label={categoryLabel} tree={categories} missing={eff.categoryId === null} />
              </button>
              {picking && (
                <ChoiceEditor
                  choices={categoryChoices(categories)}
                  initial=""
                  action={{
                    label: t('statements.review.noCategory'),
                    onPick: () => {
                      setPicking(false);
                      onDecide({ categoryId: null });
                    },
                  }}
                  onPick={(choice) => {
                    setPicking(false);
                    onDecide({ categoryId: choice.id });
                  }}
                  onCancel={() => setPicking(false)}
                />
              )}
            </div>
            {edited && partyCount > 0 && (
              <button type="button" className="btn" onClick={onApplyParty}>
                {t('statements.review.applyParty', { n: partyCount, party: row.text })}
              </button>
            )}
          </>
        ) : (
          isPair && (
            <CategoryPill
              categoryId={plan.transferCategoryId}
              label={t('statements.row.ownAccounts')}
              tree={categories}
              missing={plan.transferCategoryId === null}
            />
          )
        )}
      </div>
    </li>
  );
}
