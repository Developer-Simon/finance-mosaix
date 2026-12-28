import type { BalancePreview, BalanceSubject } from '../api/assistant';
import { Switch } from '../ui/Switch';
import { t } from '../i18n';
import { monthLabel } from '../deposits/format';

/** Auswahl eines Differenzfalls: Beginn, Betragsart und was hinausgeht. */
export function BalancePopover({ subject, preview, fresh, obscure, locked, namesSent, onFrom, onObscure, consent }: {
  subject: BalanceSubject;
  preview: BalancePreview | null;                   // letzte Antwort, auch veraltet (für die Beginn-Auswahl)
  fresh: boolean;                                   // die Antwort passt zum aktuellen Text
  obscure: boolean;
  locked: boolean;                                  // Betragsart steht fest, weil Beträge schon übermittelt wurden
  namesSent: boolean;
  onFrom(from: string): void;
  onObscure(on: boolean): void;
  /** Nur bei fehlender Freigabe der Beträge: Freigabe mit den zwei Knöpfen. */
  consent: { allowed: boolean; onCancel(): void; onAllow(): void } | null;
}) {
  const starts = preview?.starts ?? [];
  const payload = fresh ? preview?.payload ?? null : null;

  return (
    <>
      <h3>{t('assistant.balance.title')}</h3>
      <p className="hint">{t('assistant.balance.hint')}</p>
      <div className="as-choice">
        <span>{t('assistant.balance.from')}</span>
        <select
          aria-label={t('assistant.balance.from')}
          value={subject.from ?? preview?.from ?? ''}
          disabled={starts.length === 0}
          onChange={(e) => onFrom(e.target.value)}
        >
          {starts.map((start) => (
            <option key={start.month} value={start.month}>
              {monthLabel(start.month)} · {start.count}
            </option>
          ))}
        </select>
      </div>
      <div className="as-sep" />
      <label className="as-opt">
        <span>{t('assistant.balance.obscure')}<small>{t(locked ? 'assistant.balance.obscureLocked' : 'assistant.balance.obscureHint')}</small></span>
        <Switch label={t('assistant.balance.obscure')} checked={obscure} disabled={locked} onChange={onObscure} />
      </label>
      {namesSent && <p className="hint">{t('assistant.balance.namesSent')}</p>}
      <div className="as-sep" />
      <p className="hint">{t('assistant.balance.unknownNames')}</p>
      <details className="as-balance-payload">
        <summary>{t('assistant.balance.preview')}</summary>
        {payload !== null && <pre className="num">{payload}</pre>}
      </details>
      {consent && (
        <div className="as-pop-actions">
          <button type="button" className="btn" onClick={consent.onCancel}>{t('assistant.cancel')}</button>
          <button type="button" className="btn primary" disabled={!consent.allowed} onClick={consent.onAllow}>
            {t('assistant.consent.send')}
          </button>
        </div>
      )}
    </>
  );
}
