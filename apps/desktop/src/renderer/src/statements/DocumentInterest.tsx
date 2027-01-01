import type { DocumentDecisions, DocumentPlan, PlannedInterest } from '@mosaix/core/documents';
import { formatDate, formatRate } from '../deposits/format';
import { t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Switch } from '../ui/Switch';
import { ChoiceButtons } from './DocumentHoldings';

export interface DocumentInterestProps {
  plan: DocumentPlan;
  decisions: DocumentDecisions;
  onChange(next: DocumentDecisions): void;
}

/** Zinsabrechnungen der Broker-Belege: Buchungsstand, Schalter „Als Zins zählen“ und Zinssätze. */
export function DocumentInterest({ plan, decisions, onChange }: DocumentInterestProps) {
  useLocale();
  if (plan.interest.length === 0) return null;

  return (
    <section className="document-interest">
      <header className="document-head">
        <h3 className="document-title">{t('statements.interest.title')}</h3>
      </header>
      {plan.interest.map((item) => (
        <InterestBlock key={item.key} item={item} decisions={decisions} onChange={onChange} />
      ))}
    </section>
  );
}

/** Text je Zustand; Zinsbuchung mit anderem Betrag nennt beide Beträge und ändert nichts. */
export function interestStateText(item: PlannedInterest): string {
  switch (item.state) {
    case 'done': return t('statements.interest.done');
    case 'mark': return t('statements.interest.mark');
    case 'no_category': return t('statements.interest.no_category');
    case 'other_amount': return t('statements.interest.other_amount', {
      booked: item.booking === null ? '–' : formatEuro(item.booking.cents),
      net: formatEuro(item.netCents),
    });
    case 'missing': return t('statements.interest.missing');
    case 'with_statement': return t('statements.interest.with_statement');
  }
}

function InterestBlock({ item, decisions, onChange }: { item: PlannedInterest; decisions: DocumentDecisions; onChange(next: DocumentDecisions): void }) {
  return (
    <div className="document-group document-holding" data-interest={item.key}>
      <div className="document-holding-head">
        <strong>{item.bankName ?? '–'}</strong>
        <span className="document-cell num">{formatDate(item.date)} · {formatEuro(item.netCents)}</span>
      </div>
      <p className="document-state">
        <span>{interestStateText(item)}</span>
      </p>
      {item.state === 'mark' && (
        <label className="document-switch">
          <Switch
            checked={item.mark}
            label={t('statements.interest.markSwitch')}
            onChange={(on) => onChange({ ...decisions, interest: { ...decisions.interest, [item.key]: on } })}
          />
          <span>{t('statements.interest.markSwitch')}</span>
        </label>
      )}
      {item.firstRate && <p className="document-omitted">{t('statements.interest.firstRate')}</p>}
      {item.rates.length > 0 && (
        <ul className="document-lines">
          {item.rates.map((rate) => (
            <li key={rate.key} className="document-line" data-rate={rate.key}>
              {rate.state === 'conflict' ? (
                <>
                  <span className="document-line-name">{t('statements.interest.rateFrom', { date: formatDate(rate.from) })}</span>
                  <span className="document-cell num">
                    {t('statements.holdings.compare', {
                      statement: formatRate(rate.rateMilli),
                      app: rate.appMilli === null ? '–' : formatRate(rate.appMilli),
                    })}
                  </span>
                  <ChoiceButtons
                    options={[
                      { value: 'take', label: t('statements.holdings.take'), icon: 'import' },
                      { value: 'keep', label: t('statements.holdings.keep'), icon: 'check' },
                    ]}
                    current={rate.choice}
                    onPick={(value) => onChange({ ...decisions, rates: { ...decisions.rates, [rate.key]: value as 'take' | 'keep' } })}
                  />
                </>
              ) : (
                <span className="document-line-name">
                  {t('statements.interest.newRate', { date: formatDate(rate.from), rate: formatRate(rate.rateMilli) })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
