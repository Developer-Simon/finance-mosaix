import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../shell/icons';
import { Popover, useDismiss } from '../ui/Popover';
import { Switch } from '../ui/Switch';
import { t } from '../i18n';

/** Knopf „Verlauf löschen“ im Kopf, mit Rückfrage. `active` ist falsch, solange die Fläche zu ist. */
export function ClearChat({ active, onClear }: { active: boolean; onClear(disconnect: boolean): void }) {
  const [asked, setAsked] = useState<{ instant: boolean } | null>(null);
  const [disconnect, setDisconnect] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const open = active && asked !== null;

  const close = useCallback((byKey: boolean) => {
    setAsked(null);
    if (byKey) trigger.current?.focus();
  }, []);
  useDismiss(open, root, close);
  useEffect(() => { if (!active) setAsked(null); }, [active]);

  return (
    <div className="as-clear" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="btn icon-only"
        aria-label={t('assistant.clear.button')}
        title={t('assistant.clear.button')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          // Jede Rückfrage beginnt mit ausgeschaltetem Trennen.
          setDisconnect(false);
          setAsked(asked ? null : { instant: e.detail === 0 });
        }}
      >
        <Icon name="trash" />
      </button>
      <Popover
        open={open}
        instant={asked?.instant}
        className="as-clear-pop"
        origin="top right"
        role="dialog"
        label={t('assistant.clear.button')}
      >
        <p>{t('assistant.clear.text')}</p>
        <label className="as-opt">
          <span>{t('assistant.clear.disconnect')}</span>
          <Switch label={t('assistant.clear.disconnect')} checked={disconnect} onChange={setDisconnect} />
        </label>
        <div className="as-pop-actions">
          <button type="button" className="btn" onClick={() => close(true)}>{t('assistant.cancel')}</button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setAsked(null);
              onClear(disconnect);
            }}
          >
            {t('assistant.clear.confirm')}
          </button>
        </div>
      </Popover>
    </div>
  );
}
