import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Icon } from '../shell/icons';
import { Popover, useDismiss } from '../ui/Popover';
import { t } from '../i18n';
import type { ImportStep } from './AssistantContext';
import type { ReviewTarget } from './AssistantPanel';
import { anyField, counted, fieldLabel, FIELDS } from './fields';
import { IdleHint } from './IdleHint';
import { ScopePopover } from './ScopePopover';
import type { AssistantControl } from './useAssistant';

function ScopeLine({ control, review, step }: {
  control: AssistantControl;
  review: ReviewTarget | null;
  step: ImportStep;
}) {
  const scope = control.scope;
  if (step === 'files' || step === 'accounts') return <>{t('assistant.scope.later')}</>;
  if (!review) return <>{t('assistant.scope.messageOnly')}</>;
  if (!scope || !anyField(scope)) return <>{t('assistant.scope.nothing')}</>;
  const names = [
    ...FIELDS.filter((field) => scope.fields[field]).map(fieldLabel),
    t('assistant.field.categories'),
    ...(scope.examples ? [t('assistant.scope.examples')] : []),
  ];
  return <>{counted('assistant.scope.line', review.attachment.keys.length)} <b>{names.join(', ')}</b></>;
}

export function Composer({ open, control, review, step, text, onText, inputRef }: {
  open: boolean;
  control: AssistantControl;
  review: ReviewTarget | null;
  step: ImportStep | null;
  text: string;
  onText(text: string): void;
  inputRef: RefObject<HTMLTextAreaElement>;
}) {
  // consent: beim Senden geöffnet, für die Stufe mit oder ohne Umsätze.
  const [picker, setPicker] = useState<{ consent: 'message' | 'rows' | null; instant: boolean } | null>(null);
  const foot = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const latestText = useRef(text);
  latestText.current = text;

  const close = useCallback((byKey: boolean) => {
    setPicker(null);
    // Außerhalb des Imports gibt es keine Zeile am Senden-Knopf.
    if (byKey) (trigger.current ?? inputRef.current)?.focus();
  }, [inputRef]);
  // Nur solange die Fläche offen ist, gehört Escape der Auswahl.
  useDismiss(open && picker !== null, foot, close);
  useEffect(() => { if (!open) setPicker(null); }, [open]);
  useEffect(() => setPicker(null), [step]);

  const { view, scope } = control;
  const busy = view?.busy ?? false;
  const connected = view?.status.enabled === true && view.status.connection.state === 'ready';
  // Umsätze hängen nur im Schritt Prüfung an.
  const target = step === 'preview' ? review : null;
  const attachment = target?.attachment ?? null;
  const ready = connected && !busy && text.trim() !== '' && (!attachment || (scope !== null && anyField(scope)));

  const send = async (consent: boolean) => {
    const sent = text;
    setPicker(null);
    inputRef.current?.focus({ preventScroll: true });
    // Erst nach Erfolg leeren, und nur, wenn seither nichts Neues getippt wurde.
    if (await control.send(sent, attachment, consent)) {
      if (latestText.current === sent) onText('');
    }
  };

  // Umsätze brauchen eine eigene Freigabe; ohne Anhang reicht die für Nachrichten.
  const consented = view !== null && (attachment ? view.consent.rows : view.consent.message);

  const submit = (byKey: boolean) => {
    if (!ready) return;
    if (consented) void send(false);
    else setPicker({ consent: attachment ? 'rows' : 'message', instant: byKey });
  };

  const asking = picker !== null && picker.consent !== null && !consented;
  // Kommen während der kurzen Rückfrage Umsätze dazu, braucht es die Auswahl.
  const confirming = asking && picker.consent === 'message' && !attachment;
  const answers = { allowed: ready, onCancel: () => close(true), onAllow: () => void send(true) };

  return (
    <div className="as-foot" ref={foot}>
      {control.error !== null && <p className="hint warn as-note" role="alert">{control.error}</p>}
      <div className="as-composer">
        <textarea
          ref={inputRef}
          aria-label={t('assistant.input')}
          placeholder={t('assistant.input')}
          value={text}
          onChange={(e) => onText(e.target.value)}
          onPointerDown={() => setPicker(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit(true);
          }}
        />
        <div className="as-composer-row">
          {step === null ? <IdleHint /> : (
            <button
              ref={trigger}
              type="button"
              className="as-scope"
              aria-haspopup="dialog"
              aria-expanded={picker !== null}
              disabled={scope === null}
              onClick={(e) => setPicker(picker ? null : { consent: null, instant: e.detail === 0 })}
            >
              <Icon name="lock" />
              <span className="as-val"><ScopeLine control={control} review={target} step={step} /></span>
              <Icon name="chevron" className="icon as-chev" />
            </button>
          )}
          <button
            type="button"
            className="btn primary as-send"
            aria-label={t(busy ? 'assistant.cancel' : 'assistant.send')}
            disabled={!busy && !ready}
            onClick={(e) => {
              // Der zweite Klick eines Doppelklicks träfe „Abbrechen“.
              if (e.detail > 1) return;
              if (busy) control.cancel();
              else submit(e.detail === 0);
            }}
          >
            <Icon name={busy ? 'stop' : 'up'} />
          </button>
        </div>
      </div>
      <Popover
        open={open && picker !== null && !confirming && scope !== null}
        instant={picker?.instant}
        className="as-scope-pop"
        origin="24% 100%"
        role="dialog"
        label={t('assistant.scope.title')}
      >
        {scope && (
          <ScopePopover
            scope={scope}
            attachment={attachment}
            load={control.sample}
            onScope={control.setScope}
            consent={asking ? answers : null}
          />
        )}
      </Popover>
      {/* Eigene Fläche, damit beim Ausblenden nicht kurz die Auswahl erscheint. */}
      <Popover
        open={open && confirming}
        instant={picker?.instant}
        className="as-scope-pop"
        origin="92% 100%"
        role="dialog"
        label={t('assistant.consent.messageOnly')}
      >
        <p className="as-confirm">{t('assistant.consent.messageOnly')}</p>
        <div className="as-pop-actions">
          <button type="button" className="btn" onClick={answers.onCancel}>{t('assistant.cancel')}</button>
          <button type="button" className="btn primary" disabled={!answers.allowed} onClick={answers.onAllow}>
            {t('assistant.consent.send')}
          </button>
        </div>
      </Popover>
    </div>
  );
}
