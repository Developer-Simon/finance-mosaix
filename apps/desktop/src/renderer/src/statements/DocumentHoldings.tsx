import type { DocumentDecisions, DocumentPlan, PlannedHoldings } from '@mosaix/core/documents';
import { formatDate, monthLabel } from '../deposits/format';
import { formatQuantity } from '../portfolio/format';
import { getLocale, t, useLocale } from '../i18n';
import { Icon, type IconName } from '../shell/icons';
import { allPrices, allQuantities } from './documentModel';
import { BROKER_NAME } from './DocumentDepots';

/** Mikro-Euro je Euro, wie im Kern. */
const MICRO_PER_EURO = 1_000_000;

export interface DocumentHoldingsProps {
  plan: DocumentPlan;
  decisions: DocumentDecisions;
  onChange(next: DocumentDecisions): void;
}

/** Kurse und Stückzahlen der Depotauszüge. Neue Kurse stehen schon fest; Konflikte und Abweichungen brauchen eine Wahl. */
export function DocumentHoldings({ plan, decisions, onChange }: DocumentHoldingsProps) {
  useLocale();
  if (plan.holdings.length === 0) return null;

  const hasConflicts = plan.holdings.some((item) => item.prices.some((price) => price.state === 'conflict'));
  const hasQuantities = plan.holdings.some((item) => item.quantities.length > 0);

  return (
    <section className="document-holdings">
      <header className="document-head">
        <h3 className="document-title">{t('statements.holdings.title')}</h3>
        {hasConflicts && (
          <>
            <button type="button" className="btn" onClick={() => onChange(allPrices(decisions, plan, 'take'))}>
              {t('statements.holdings.takeAll')}
            </button>
            <button type="button" className="btn" onClick={() => onChange(allPrices(decisions, plan, 'keep'))}>
              {t('statements.holdings.keepAll')}
            </button>
          </>
        )}
        {hasQuantities && (
          <>
            <button type="button" className="btn" onClick={() => onChange(allQuantities(decisions, plan, 'add'))}>
              {t('statements.holdings.addAll')}
            </button>
            <button type="button" className="btn" onClick={() => onChange(allQuantities(decisions, plan, 'leave'))}>
              {t('statements.holdings.leaveAll')}
            </button>
          </>
        )}
      </header>

      {plan.holdings.map((item) => (
        <HoldingBlock key={item.key} plan={plan} item={item} decisions={decisions} onChange={onChange} />
      ))}
    </section>
  );
}

interface BlockProps extends DocumentHoldingsProps {
  item: PlannedHoldings;
}

/** Ein Depotauszug: Kopf mit Zählung, nicht gelesene Positionen, Kurskonflikte und Stückabweichungen. */
function HoldingBlock({ plan, item, decisions, onChange }: BlockProps) {
  const depot = plan.depots.find((d) => d.id === item.depotId)?.name ?? null;
  const name = (key: string) => plan.securities.find((s) => s.key === key)?.ref.name ?? key;
  const news = item.prices.filter((price) => price.state === 'new');
  const conflicts = item.prices.filter((price) => price.state === 'conflict');
  const conflictText = conflicts.length === 1 ? t('statements.holdings.conflict', { n: 1 }) : t('statements.holdings.conflicts', { n: conflicts.length });

  // Ohne offene Zeilen ist der Auszug schon übernommen; er bleibt sichtbar, statt kommentarlos zu fehlen.
  const known = item.prices.length === 0 && item.quantities.length === 0 && item.omitted.length === 0;

  return (
    <div className="document-group document-holding" data-holding={item.key}>
      <div className="document-holding-head">
        <strong>{depot === null || depot.trim() === BROKER_NAME[item.broker] ? BROKER_NAME[item.broker] : `${BROKER_NAME[item.broker]} · ${depot}`}</strong>
        <span className="document-cell num">{formatDate(item.date)}</span>
      </div>
      {known && <p className="document-count">{t('statements.holdings.known')}</p>}
      {!known && item.prices.length + item.equalPrices > 0 && (
        <p className="document-count">
          {t('statements.holdings.head', { new: news.length, conflicts: conflictText, equal: item.equalPrices })}
        </p>
      )}
      {item.omitted.length > 0 && (
        <p className="document-omitted">{t('statements.holdings.omitted', { list: item.omitted.join(', ') })}</p>
      )}
      <ul className="document-lines">
        {news.map((price) => (
          <li key={price.key} className="document-line" data-price={price.key}>
            <span className="document-line-name">
              {name(price.securityKey)} · {monthLabel(price.month)}
            </span>
            <span className="document-cell num">{`${formatPrice(price.micro)} €`}</span>
          </li>
        ))}
        {conflicts.map((price) => (
          <li key={price.key} className="document-line" data-price={price.key} data-open={price.choice === null ? 'true' : undefined}>
            <span className="document-line-name">
              {name(price.securityKey)} · {monthLabel(price.month)}
            </span>
            <span className="document-cell num">
              {t('statements.holdings.compare', { statement: formatPrice(price.micro), app: price.appMicro === null ? '–' : formatPrice(price.appMicro) })}
            </span>
            <ChoiceButtons
              options={[
                { value: 'take', label: t('statements.holdings.take'), icon: 'import' },
                { value: 'keep', label: t('statements.holdings.keep'), icon: 'check' },
              ]}
              current={price.choice}
              onPick={(value) => onChange({ ...decisions, prices: { ...decisions.prices, [price.key]: value as 'take' | 'keep' } })}
            />
          </li>
        ))}
        {item.quantities.map((quantity) => (
          <li key={quantity.key} className="document-line" data-quantity={quantity.key} data-open={quantity.choice === null ? 'true' : undefined}>
            <span className="document-line-name">{name(quantity.securityKey)}</span>
            <span className="document-cell num">
              {t('statements.holdings.compare', { statement: formatQuantity(quantity.statement), app: formatQuantity(quantity.app) })}
            </span>
            <ChoiceButtons
              options={quantity.options.map((option) => ({
                value: option, label: quantityLabel(option, quantity.addAs), icon: QUANTITY_ICON[option], disabled: option === 'add' && quantity.noPrice,
              }))}
              current={quantity.choice}
              onPick={(value) => onChange({ ...decisions, quantities: { ...decisions.quantities, [quantity.key]: value as 'add' | 'leave' | 'assign' } })}
            />
            {quantity.noPrice && <span className="document-line-reason">{t('statements.holdings.noPrice')}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Auswahl als Knopfreihe; die gewählte Stelle ist gedrückt, nichts ist vorausgewählt. */
export function ChoiceButtons({ options, current, onPick }: {
  options: { value: string; label: string; icon: IconName; disabled?: boolean }[];
  current: string | null;
  onPick(value: string): void;
}) {
  return (
    <span className="document-choices">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="btn"
          aria-pressed={current === option.value}
          disabled={option.disabled}
          onClick={() => onPick(option.value)}
        >
          <Icon name={option.icon} />
          {option.label}
        </button>
      ))}
    </span>
  );
}

const QUANTITY_ICON: Record<'add' | 'leave' | 'assign', IconName> = { add: 'plus', leave: 'ban', assign: 'depot' };

function quantityLabel(option: 'add' | 'leave' | 'assign', addAs: 'open' | 'buy' | 'sell'): string {
  if (option === 'leave') return t('statements.holdings.leave');
  if (option === 'assign') return t('statements.holdings.assign');
  return t(`statements.holdings.addAs.${addAs}`);
}

/** Kurs in Euro mit bis zu vier Nachkommastellen, je nach Sprache formatiert. */
export function formatPrice(micro: number): string {
  return new Intl.NumberFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(micro / MICRO_PER_EURO);
}
