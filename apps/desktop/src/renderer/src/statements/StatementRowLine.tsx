import type { CategoryNode } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { BookingCandidate, BookingChoice, RowDecision, StatementPlan, StatementRow } from '@mosaix/core/statements';
import type { PlannedRowLink } from '@mosaix/core/documents';
import type { Choice } from '../ledger/ChoiceEditor';
import { CategoryPicker } from './CategoryPicker';
import { categoryPath } from '../ledger/listModel';
import { t, type MessageKey } from '../i18n';
import { Icon } from '../shell/icons';
import { Switch } from '../ui/Switch';
import { CategoryPill } from '../ui/CategoryPill';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { effective } from './rowsModel';
import { suggestionLabels } from './suggestionLabel';
import type { Arrival } from './useArrivals';

/** Wert der Buchungswahl im Auswahlmenü: „new“, „skip“, „link:<Id>“ oder „“ (offen). */
export function bookingValue(booking: BookingChoice | null): string {
  if (booking === null) return '';
  if (typeof booking === 'string') return booking;
  return `link:${booking.link}`;
}

/** Beschriftung eines Buchungskandidaten im Auswahlmenü, mit Excel-Nr. oder Datum. */
export function candidateLabel(c: BookingCandidate): string {
  return c.excelNr !== null
    ? t('statements.row.link', { nr: c.excelNr, text: c.text })
    : t('statements.row.linkDate', { date: c.date, text: c.text });
}

/** Buchbare Kategorien als Auswahl: Unterkategorien mit Pfad, Hauptkategorien nur ohne Unterkategorien. */
function categoryChoices(categories: CategoryNode[]): Choice[] {
  return categories
    .flatMap((main) => (main.children.length === 0 ? [main] : main.children))
    .map((c) => ({ id: c.id, label: categoryPath(c.id, categories) }));
}

/** Beschriftung der Art eines Vorgangs im Hinweis an der Auszugszeile. */
const LINK_KIND: Record<PlannedRowLink['kind'], MessageKey> = {
  buy: 'statements.row.linkKind.buy',
  sell: 'statements.row.linkKind.sell',
  dividend: 'statements.row.linkKind.dividend',
};

/** Eine Zeile der Prüfung: Buchung, Übertrag, Text und Kategorie. */
export function StatementRowLine({ plan, row, decision, takenLinks, categories, edited, arrival, partyCount, select, member, grouped, link, onLink, onDecide, onApplyParty }: {
  plan: StatementPlan;
  row: StatementRow;
  decision: RowDecision | undefined;
  /** Buchung-Id → Schlüssel der Zeile, die sie gewählt hat. */
  takenLinks: Map<number, string>;
  categories: CategoryNode[];
  /** Text oder Kategorie wurden auf dieser Zeile geändert. */
  edited: boolean;
  /** Gesetzt, wenn ein Vorschlag des Assistenten eben eingetroffen ist. */
  arrival: Arrival | undefined;
  /** Anzahl weiterer neu gebuchter Zeilen mit derselben Gegenpartei. */
  partyCount: number;
  /** Kontrollkästchen zum Zusammenrechnen; fehlt, wenn die Zeile nicht wählbar ist. */
  select?: { checked: boolean; disabled: boolean; onToggle(checked: boolean): void; inputRef(el: HTMLInputElement | null): void };
  /** Zeile einer Gruppe: ohne Buchungs-, Übertrags- und Textwahl. 'linked' auch ohne Kategorie. */
  member?: 'new' | 'linked';
  /** Schlüssel gruppierter Zeilen; sie sind keine Übertragspartner. */
  grouped?: ReadonlySet<string>;
  /** Älterer Vorgang aus den Belegen, zu dem diese Zeile gehört. */
  link?: PlannedRowLink;
  /** Schalter: die Zeile zu dem Vorgang zählen oder nicht. */
  onLink?(linked: boolean): void;
  onDecide(patch: RowDecision): void;
  onApplyParty(): void;
}) {
  const eff = effective(row, decision);
  const isNew = eff.booking === 'new';
  const isPair = eff.partner !== null;
  // Zeilen einer Gruppe behalten nur Kategorie und Quellen.
  const editable = member === undefined;

  const bookingChoices: MenuChoice<string>[] = [
    { value: 'new', label: t('statements.row.new') },
    // Teilzeile einer Buchung: intern wie überspringen, benannt nach der Buchung.
    {
      value: 'skip',
      label: row.containedIn === null
        ? t('statements.row.skip')
        : row.containedIn.excelNr !== null
          ? t('statements.row.contained', { nr: row.containedIn.excelNr, text: row.containedIn.text })
          : t('statements.row.containedDate', { date: row.containedIn.date, text: row.containedIn.text }),
    },
    ...row.candidates
      .filter((c) => {
        const owner = takenLinks.get(c.transactionId);
        return owner === undefined || owner === row.key;
      })
      .map((c): MenuChoice<string> => ({ value: `link:${c.transactionId}`, label: candidateLabel(c) })),
  ];
  if (eff.booking === null) {
    bookingChoices.unshift({ value: '', label: t('statements.row.open', { n: row.candidates.length }) });
  }

  const accountName = (iban: string) => plan.statements.find((s) => s.iban === iban)?.name ?? iban;
  const partnerOpen = eff.partner === null && row.open.includes('partner');
  // Gruppierte Zeilen sind keine Übertragspartner.
  const partnerChoices: MenuChoice<string>[] = [
    { value: 'none', label: t('statements.row.noTransfer') },
    ...row.partners
      .filter((p) => !grouped?.has(p.key))
      .map((p): MenuChoice<string> => ({
        value: p.key,
        label: t('statements.row.transfer', { account: accountName(p.iban), date: p.date }),
      })),
  ];
  if (partnerOpen) partnerChoices.unshift({ value: '', label: t('statements.row.transferOpen') });

  // Ein Übertrag ohne eigene Wahl bekommt „Eigene Konten“ statt „Ohne Kategorie“; der Server setzt sie.
  const categoryLabel = eff.categoryId !== null
    ? categoryPath(eff.categoryId, categories)
    : t(eff.transfer ? 'statements.row.ownAccounts' : 'statements.review.noCategory');
  const sources = isNew ? suggestionLabels(eff) : [];
  // Es bewegt sich, was neu ist: die Kategorie selbst, bei neuem Text allein dessen Quelle.
  const arriving = arrival?.category === true && eff.categorySource?.kind === 'assistant';
  const textArriving = !arriving && arrival?.text === true && eff.textSource?.kind === 'assistant';
  const delay = arrival ? { animationDelay: `${arrival.delay}ms` } : undefined;
  // Vorgang und Verwendungszweck helfen beim Eintragen von Hand; die ganze Auszugszeile, wenn beide nichts ergänzen.
  const details = [row.operation, row.purpose].filter((part) => part !== '' && part !== row.text).join(' · ') || row.rawText;

  const head = (
    <>
      <span className="statement-period">{row.bookingDate}</span>
      <span className="statement-row-text">{row.text}</span>
    </>
  );

  return (
    <li className={`statement-row${eff.open ? ' is-open' : ''}`}>
      <div className="statement-row-main">
        {select ? (
          <label className="row-select">
            <input
              type="checkbox"
              className="checkbox"
              aria-label={t('statements.group.select', { text: row.text })}
              checked={select.checked}
              disabled={select.disabled}
              ref={select.inputRef}
              onChange={(event) => select.onToggle(event.target.checked)}
            />
            {head}
          </label>
        ) : head}
        <span className={row.cents > 0 ? 'statement-row-amount in' : 'statement-row-amount'}>{formatCents(row.cents)}</span>
        {row.previous === 'deleted' && <span className="chip none">{t('statements.row.deleted')}</span>}
        {row.previous === 'skipped' && <span className="chip none">{t('statements.row.skipped')}</span>}
      </div>
      {details !== row.text && <p className="statement-row-details">{details}</p>}
      {link && (
        <div className="statement-row-link">
          <span>{t('statements.row.linkTo', { kind: t(LINK_KIND[link.kind]), name: link.securityName })}</span>
          <Switch checked={link.linked} label={t('statements.row.linkSwitch')} onChange={(on) => onLink?.(on)} />
        </div>
      )}
      {member !== 'linked' && (
        <div className="statement-row-controls">
          {editable && (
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
          )}
          {editable && row.partners.length > 0 && (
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
          {editable && row.partners.length === 0 && row.ownTransfer && eff.partner === null && (
            <span className="statement-period">{t('statements.row.transferNoPartner')}</span>
          )}
          {isNew ? (
            <>
              {editable && (
                <input
                  type="text"
                  className="cat-input"
                  aria-label={t('statements.row.text')}
                  value={eff.text}
                  onChange={(event) => onDecide({ text: event.target.value })}
                />
              )}
              <CategoryPicker
                label={t('statements.row.category')}
                choices={categoryChoices(categories)}
                noneLabel={t('statements.review.noCategory')}
                onPick={(id) => onDecide({ categoryId: id })}
                onNone={() => onDecide({ categoryId: null })}
              >
                <CategoryPill
                  // Neuer Schlüssel je Vorschlag: Ein geänderter Vorschlag bewegt sich erneut.
                  key={arriving ? eff.categoryId : 'still'}
                  categoryId={eff.categoryId}
                  label={categoryLabel}
                  tree={categories}
                  missing={eff.categoryId === null && !eff.transfer}
                  className={arriving ? 'as-arrive' : undefined}
                  style={arriving ? delay : undefined}
                />
              </CategoryPicker>
              {sources.map((source) => {
                const moving = source.assistant && textArriving;
                return (
                  <span
                    // Neuer Schlüssel je Text: Ein geänderter Vorschlag bewegt sich erneut.
                    key={`${source.textOnly}:${moving ? eff.text : 'still'}`}
                    className={`statement-source${source.assistant ? ' assistant' : ''}${moving ? ' as-arrive' : ''}`}
                    style={moving ? delay : undefined}
                  >
                    {source.assistant && <Icon name="sparkle" />}
                    {source.label}
                  </span>
                );
              })}
              {editable && edited && partyCount > 0 && (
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
      )}
    </li>
  );
}
