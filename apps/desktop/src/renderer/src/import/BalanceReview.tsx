import { Fragment } from 'react';
import { formatCents } from '@mosaix/core/money';
import type { BalanceDiffRow, DepositDiffRow, RowAction, DiffStatus } from '../api/imports';
import { t } from '../i18n';
import { Segmented } from '../ui/Segmented';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { ROW_CLASS, STATUS_KEYS, actionLabel } from './labels';

interface Props {
  balances: (BalanceDiffRow | DepositDiffRow)[];
  decisions: Record<string, RowAction>;
  onDecide(key: string, action: RowAction): void;
  /** Überschrift des Abschnitts. */
  title: string;
  /** Festgeld-Abschnitt: ohne alten Stand zeigt der Abschnitt den App-Wert als alten Wert. */
  isDeposit?: boolean;
  kinds?: Record<string, 'interest' | 'flow'>;
  onKind?(key: string, kind: 'interest' | 'flow'): void;
  /** Spaltenkopf der Namensspalte. */
  nameLabel: string;
  /** Summenzeilen: gewähltes Festgeld für die Differenz (Zeilenschlüssel → Festgeld-Id). */
  assignments?: Record<string, number>;
  onAssign?(key: string, depositId: number): void;
}

/** Alter Wert durchgestrichen vor dem neuen; ohne alten Wert (base null) nur der neue. */
export function changedValue(now: string, before: string | undefined) {
  if (before === undefined || before === now) return now;
  return (
    <>
      <span className="old">{before}</span> <span>{now}</span>
    </>
  );
}

const amountOf = (value: { cents: number } | null): string => (value === null ? '' : formatCents(value.cents));

/** Abschnitt für Kontostände oder Festgelder: nur Stände mit Status ≠ unchanged, mit Auswahl wie bei den Buchungen. */
export function BalanceReview({ balances, decisions, onDecide, title, nameLabel, isDeposit = false, kinds = {}, onKind = () => {}, assignments = {}, onAssign = () => {} }: Props) {
  const visible = balances.filter((b) => b.status !== 'unchanged');
  if (visible.length === 0) return null;

  return (
    <section className="balance-review" aria-label={title}>
      <div className="review-card">
      <table className="import-table review-table">
        <thead>
          <tr>
            <th className="mark">{t('import.col.mark')}</th>
            <th>{nameLabel}</th>
            <th className="amount">{t('import.col.amount')}</th>
            <th className="act" />
          </tr>
        </thead>
        <tbody>
          {visible.map((b) => {
            const status = b.status as Exclude<DiffStatus, 'unchanged'>;
            const shown = status === 'app_changed' ? b.app : (b.excel ?? b.app);
            let old = (status === 'excel_changed' || status === 'conflict') && b.base !== null ? amountOf(b.base) : undefined;
            if (isDeposit && (status === 'excel_changed' || status === 'conflict') && b.base === null && b.app !== null) {
              old = amountOf(b.app);
            }

            const choices: MenuChoice<RowAction | ''>[] = [];
            if (b.defaultAction === null) choices.push({ value: '', label: t('import.action.choose') });
            const action = decisions[b.key] ?? b.defaultAction;
            const isSum = 'parts' in b && b.status !== 'unchanged';
            for (const choice of b.allowed) {
              choices.push({ value: choice, label: isSum && choice === 'take_excel' ? t('import.sum.assign') : actionLabel(choice, false) });
            }
            const eligible = 'parts' in b ? (b.parts ?? []).filter((part) => part.eligible) : [];
            const assigned = assignments[b.key] ?? ('assign' in b ? b.assign ?? null : null);
            const diff = 'diffCents' in b && (action === 'add' || action === 'take_excel') ? b.diffCents : undefined;
            const suggested = 'suggested' in b ? b.suggested : undefined;

            return (
              <Fragment key={b.key}>
                <tr className={ROW_CLASS[status]}>
                  <td className="mark cut">
                    <span className={`review-mark ${status}`}>{t(STATUS_KEYS[status])}</span>
                  </td>
                  <td className="cut">{b.name}</td>
                  <td className="review-amount cut">{changedValue(amountOf(shown), old)}</td>
                  <td className="act">
                    {b.allowed.length > 0 && (
                      <div className="review-action">
                        <SelectMenu
                          label={b.name}
                          value={decisions[b.key] ?? b.defaultAction ?? ''}
                          choices={choices}
                          onChange={(action) => {
                            if (action !== '') onDecide(b.key, action);
                          }}
                        />
                      </div>
                    )}
                  </td>
                </tr>
                {diff !== undefined && (
                  <tr className="review-sub">
                    <td />
                    <td colSpan={3}>
                      <div className="review-kind">
                        <span className="review-kind-value">{t('import.kind.diff', { value: `${diff > 0 ? '+' : ''}${formatCents(diff)}` })}</span>
                        <Segmented
                          label={t('import.kind.label', { name: b.name })}
                          value={kinds[b.key] ?? suggested ?? 'flow'}
                          choices={[{ value: 'interest', label: t('import.kind.interest') }, { value: 'flow', label: t('import.kind.flow') }]}
                          onChange={(kind) => onKind(b.key, kind)}
                        />
                      </div>
                    </td>
                  </tr>
                )}
                {isSum && action === 'take_excel' && (
                  <tr className="review-sub">
                    <td />
                    <td colSpan={3}>
                      <div className="review-kind">
                        <span className="review-kind-value">{t('import.sum.to')}</span>
                        <SelectMenu
                          label={t('import.sum.to')}
                          hideLabel
                          value={assigned ?? ''}
                          choices={[{ value: '', label: t('import.action.choose') }, ...eligible.map((part) => ({ value: part.depositId, label: part.name }))]}
                          onChange={(depositId) => {
                            if (depositId !== '') onAssign(b.key, depositId);
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                )}
                {status === 'conflict' && (
                  <tr className="review-sub">
                    <td colSpan={4} className="cut">
                      <div>{t('import.excel', { value: amountOf(b.excel) })}</div>
                      <div>{t('import.app', { value: amountOf(b.app) })}</div>
                    </td>
                  </tr>
                )}
                {'outside' in b && b.outside === true && (
                  <tr className="review-sub">
                    <td colSpan={4} className="cut">
                      <div>{t('import.deposit.outside')}</div>
                      <div>{t('import.excel', { value: amountOf(b.excel) })}</div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
    </section>
  );
}
