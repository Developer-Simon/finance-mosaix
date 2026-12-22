import { useEffect, useRef, useState } from 'react';
import type { Attachment, DataScope, ScopeSample } from '../api/assistant';
import { Segmented } from '../ui/Segmented';
import { Switch } from '../ui/Switch';
import { t } from '../i18n';
import { cellText, counted, fieldLabel, FIELDS } from './fields';

/** Beispielumsatz vom Server. Bis zur neuen Antwort bleibt der alte stehen. */
function useSample(
  attachment: Attachment | null,
  scope: DataScope,
  load: (attachment: Attachment, scope: DataScope) => Promise<ScopeSample>,
): ScopeSample | null {
  const [sample, setSample] = useState<ScopeSample | null>(null);
  const latest = useRef({ attachment, scope, load });
  latest.current = { attachment, scope, load };
  // Jede Abfrage der Ansicht liefert neue Objekte: nur ein neuer Inhalt fragt neu.
  const key = JSON.stringify([attachment, scope]);

  useEffect(() => {
    const now = latest.current;
    if (!now.attachment) return;
    let stale = false;
    now.load(now.attachment, now.scope).then((answer) => { if (!stale) setSample(answer); }, () => {});
    return () => { stale = true; };
  }, [key]);

  return attachment ? sample : null;
}

export function ScopePopover({ scope, attachment, load, onScope, consent }: {
  scope: DataScope;
  attachment: Attachment | null;
  load(attachment: Attachment, scope: DataScope): Promise<ScopeSample>;
  onScope(scope: DataScope): void;
  /** Nur vor der ersten Nachricht: Freigabe mit den zwei Knöpfen. */
  consent: { allowed: boolean; onCancel(): void; onAllow(): void } | null;
}) {
  const sample = useSample(attachment, scope, load);
  const row = sample?.sample;
  const present = row ? FIELDS.filter((field) => row[field] !== undefined) : [];

  return (
    <>
      <h3>{t('assistant.scope.title')}</h3>
      <p className="hint">{t('assistant.scope.hint')}</p>
      <div className="as-choice">
        <span>{t('assistant.scope.rows')}</span>
        <Segmented
          label={t('assistant.scope.rows')}
          value={scope.rows}
          choices={(['uncategorised', 'all'] as const).map((value) => (
            { value, label: t(`assistant.scope.rows.${value}`) }
          ))}
          onChange={(rows) => onScope({ ...scope, rows })}
        />
      </div>
      <label className="as-opt">
        <span>{t('assistant.scope.replaceRules')}</span>
        <Switch
          label={t('assistant.scope.replaceRules')}
          checked={scope.replaceRules}
          onChange={(replaceRules) => onScope({ ...scope, replaceRules })}
        />
      </label>
      <div className="as-sep" />
      <div className="as-grid2">
        {FIELDS.map((field) => (
          <label key={field} className="as-opt">
            <span>{fieldLabel(field)}</span>
            <Switch
              label={fieldLabel(field)}
              checked={scope.fields[field]}
              onChange={(on) => onScope({ ...scope, fields: { ...scope.fields, [field]: on } })}
            />
          </label>
        ))}
      </div>
      <div className="as-sep" />
      <label className="as-opt">
        <span>{t('assistant.field.categories')}<small>{t('assistant.field.categoriesHint')}</small></span>
        <Switch label={t('assistant.field.categories')} checked disabled onChange={() => {}} />
      </label>
      <label className="as-opt">
        <span>{t('assistant.field.examples')}<small>{t('assistant.field.examplesHint')}</small></span>
        <Switch
          label={t('assistant.field.examples')}
          checked={scope.examples}
          onChange={(on) => onScope({ ...scope, examples: on })}
        />
      </label>
      {scope.examples && (
        <div className="as-choice">
          <span>{t('assistant.scope.horizon')}</span>
          <Segmented
            label={t('assistant.scope.horizon')}
            value={scope.examplesMonths === null ? 'all' : `${scope.examplesMonths}`}
            choices={(['3', '12', 'all'] as const).map((value) => (
              { value, label: t(`assistant.scope.horizon.${value}`) }
            ))}
            onChange={(value) => onScope({
              ...scope, examplesMonths: value === 'all' ? null : value === '3' ? 3 : 12,
            })}
          />
        </div>
      )}
      <div className="as-sep" />
      <label className="as-opt">
        <span>{t('assistant.scope.memory')}<small>{t('assistant.scope.memoryHint')}</small></span>
        <Switch
          label={t('assistant.scope.memory')}
          checked={scope.memory}
          onChange={(memory) => onScope({ ...scope, memory })}
        />
      </label>
      {attachment && (
        <div className="as-sample">
          <b>{t('assistant.sample.title')}</b>
          {sample && (
            <dl>
              {present.map((field) => (
                <div key={field} style={{ display: 'contents' }}>
                  <dt>{fieldLabel(field)}</dt><dd>{cellText(field, row![field])}</dd>
                </div>
              ))}
              {present.length === 0 && <dd className="hint">{t('assistant.sample.empty')}</dd>}
            </dl>
          )}
          {sample && sample.withheld > 0 && <p className="hint">{counted('assistant.withheld', sample.withheld)}</p>}
        </div>
      )}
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
