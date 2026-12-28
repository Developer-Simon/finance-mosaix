import { useEffect, useRef, useState } from 'react';
import type { SavingsDetail } from '@mosaix/core';
import type { DepositsApi } from '../api/deposits';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { formatEuro } from '../reports/format';
import { formatRate, monthLabel } from './format';
import { useDetail } from './useDetail';
import { useSheet } from './useSheet';

export interface SavingsSheetProps {
  /** Die gewählte Tagesgeld-Konto-Id (Bankkonto); null, wenn das Blatt zu ist. */
  selected: number | null;
  api: DepositsApi;
  /** Der angezeigte Monat. */
  month: string;
  /** Zählt nach jedem Schritt hoch; die Einzelheiten werden dann neu geholt. */
  revision: number;
  onClose(): void;
  /** Öffnet den Dialog „Konten“. */
  onAccounts(): void;
  /** Führt einen Schritt aus und meldet ihn; wirft bei Ablehnung. */
  commit(step: () => Promise<unknown>, text?: string): Promise<void>;
  /** Das Konto ist jetzt ein Festgeld; das Blatt wechselt dorthin. */
  onConverted(depositId: number): void;
}

/** Ein Tagesgeldkonto im Seitenblatt: Stand, Zinssatz, Zinsen und Gutschriften; umwandelbar in ein Festgeld. */
export function SavingsSheet({ selected, api, month, revision, onClose, onAccounts, commit, onConverted }: SavingsSheetProps) {
  useLocale();
  const { id, open, asideRef, dismiss } = useSheet(selected, onClose);

  const detail = useDetail<SavingsDetail | null>(
    () => (id === null
      ? Promise.resolve(null)
      : api.savings(id, month).catch((err: unknown) => {
        // Das Konto gibt es nicht mehr (etwa nach einem Wechsel des Buchs): das Blatt schließt still.
        if ((err as { code?: unknown } | null)?.code === 'not_found') onClose();
        throw err;
      })),
    [id, month, revision],
    id,
  );

  const d = detail.data;
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    setFailure(null);
  }, [month, selected]);
  const busy = useRef(false);

  const toDeposit = async () => {
    if (busy.current || id === null) return;
    busy.current = true;
    setFailure(null);
    let depositId: number | null = null;
    try {
      await commit(async () => {
        depositId = (await api.toDeposit(id)).id;
      }, t('deposits.toast.toDeposit'));
      if (depositId !== null) onConverted(depositId);
    } catch (err) {
      setFailure(errorText(err));
    } finally {
      busy.current = false;
    }
  };
  const year = month.slice(0, 4);
  const shownError = open ? failure ?? detail.error : null;

  return (
    <aside
      ref={asideRef}
      className={`dep-sheet${open ? ' on' : ''}`}
      aria-label={t('deposits.sheet')}
      {...(open ? {} : ({ inert: '' } as object))}
    >
      <header className="dep-sheet-head">
        <div className="dep-sheet-title">
          <h2 title={d?.name ?? undefined}>{d?.name ?? ''}</h2>
          <span className="dep-sub">{d === null ? monthLabel(month) : `${t(`balances.kind.${d.kind}`)} · ${monthLabel(month)}`}</span>
        </div>
        <button
          type="button"
          className="btn ghost icon-only dep-sheet-close"
          aria-label={t('deposits.close')}
          title={t('deposits.close')}
          onClick={dismiss}
        >
          <Icon name="close" />
        </button>
      </header>

      <div className="dep-sheet-body">
        {shownError !== null && <p className="dep-alert" role="alert">{shownError}</p>}
        {d !== null && (
          <>
            <div className="dep-sheet-stand num">{d.standCents === null ? '–' : formatEuro(d.standCents)}</div>
            <section className="dep-sheet-sec">
              <dl className="dep-facts num">
                <dt>{t('deposits.availability')}</dt>
                <dd>{t('deposits.anytime')}</dd>
                <dt>{t('deposits.rate')}</dt>
                <dd>{d.rateMilli === null ? '–' : t('deposits.rateVariable', { rate: formatRate(d.rateMilli) })}</dd>
                <dt>{t('deposits.interestYear', { year })}</dt>
                <dd>{d.interestGap !== null ? t('deposits.gap') : formatEuro(d.receivedCents ?? 0)}</dd>
              </dl>
              {d.interestGap !== null && <p className="dep-sub">{t(`deposits.gap.${d.interestGap}`)}</p>}
            </section>

            {d.interestGap === null && (
              <section className="dep-sheet-sec">
                <h3>{t('deposits.credits')}</h3>
                {d.interest.length === 0 && <p className="dep-sub">{t('deposits.noCredits')}</p>}
                {d.interest.map((z) => (
                  <div key={z.month} className="dep-li">
                    <span>{monthLabel(z.month)}</span>
                    <span className="num">{formatEuro(z.cents)}</span>
                  </div>
                ))}
              </section>
            )}

            <section className="dep-sheet-sec dep-sheet-manage">
              <p className="dep-sub">{t('deposits.savingsNote')}</p>
              <div className="dep-actions-row">
                <button type="button" className="btn" onClick={onAccounts}>{t('deposits.accounts')}</button>
                {d.kind === 'savings' && <button type="button" className="btn" onClick={() => void toDeposit()}>{t('deposits.toDeposit')}</button>}
              </div>
              {d.kind === 'savings' && <p className="dep-sub">{t('deposits.toDepositNote')}</p>}
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
