import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { BalancePreview, BalanceSubject, BalanceTarget } from '../api/assistant';
import { Icon } from '../shell/icons';
import { Popover, useDismiss } from '../ui/Popover';
import { errorText, t } from '../i18n';
import { monthLabel } from '../deposits/format';
import type { ImportStep } from './AssistantContext';
import { BalancePopover } from './BalancePopover';
import type { ReviewTarget } from './AssistantPanel';
import { anyField, counted, fieldLabel, FIELDS } from './fields';
import { IdleHint } from './IdleHint';
import { ScopePopover } from './ScopePopover';
import type { AssistantControl } from './useAssistant';

/** Pause nach der letzten Eingabe, bevor die Vorschau neu geholt wird. */
const PREVIEW_DELAY = 300;

/** Antwort der Vorschau mit dem Stand, zu dem sie geholt wurde. */
interface PreviewState { key: string; data: BalancePreview | null; error: string | null }

type Consent = 'message' | 'rows' | 'balances';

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

export function Composer({ open, control, review, step, text, onText, inputRef, balance, onBalance }: {
  open: boolean;
  control: AssistantControl;
  review: ReviewTarget | null;
  step: ImportStep | null;
  text: string;
  onText(text: string): void;
  inputRef: RefObject<HTMLTextAreaElement>;
  balance: BalanceSubject | null;                     // Differenzfall; ersetzt den Import-Bezug
  onBalance(next: BalanceSubject | null): void;
}) {
  // consent: beim Senden geöffnet, für die Stufe mit oder ohne Umsätze.
  const [picker, setPicker] = useState<{ consent: Consent | null; instant: boolean } | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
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
  const obscure = view?.balance.obscure ?? false;
  const locked = (view?.balance.active ?? null) !== null;
  // Mit Fall hängt kein Import-Anhang an: Anhang und Fall gehen nicht zusammen.
  const target = step === 'preview' && balance === null ? review : null;
  const attachment = target?.attachment ?? null;

  // Die Vorschau gehört zu Fall, Beginn, Betragsart und Text. Ändert sich nur der Text, wartet sie.
  const requestKey = balance === null ? null : JSON.stringify([balance.month, balance.accountId, balance.from, obscure, text]);
  const seq = useRef(0);
  const lastText = useRef(text);
  useEffect(() => {
    if (balance === null) return;
    const delay = lastText.current === text ? 0 : PREVIEW_DELAY;
    lastText.current = text;
    const id = ++seq.current;
    const subject: BalanceTarget = { month: balance.month, accountId: balance.accountId, from: balance.from };
    const timer = setTimeout(() => {
      control.previewBalance(subject, text).then(
        (data) => { if (seq.current === id) setPreview({ key: requestKey!, data, error: null }); },
        (error: unknown) => {
          if (seq.current === id) setPreview((prev) => ({ key: requestKey!, data: prev?.data ?? null, error: errorText(error) }));
        },
      );
    }, delay);
    return () => clearTimeout(timer);
  }, [requestKey]);

  // Nur die Antwort zum aktuellen Stand zählt; der Beginn-Auswahl genügt die letzte.
  const shown = preview !== null && preview.key === requestKey ? preview : null;
  const current = shown !== null && shown.error === null ? shown.data : null;
  const latest = preview?.data ?? null;
  const previewOk = current !== null && !current.tooLarge;
  const ready = connected && !busy && text.trim() !== ''
    && (balance !== null ? previewOk : (!attachment || (scope !== null && anyField(scope))));

  const send = async (consent: boolean) => {
    const sent = text;
    setPicker(null);
    inputRef.current?.focus({ preventScroll: true });
    const balanceTarget = balance === null ? null : { month: balance.month, accountId: balance.accountId, from: balance.from };
    // Ohne Fall bleibt der Aufruf wie bisher.
    const sentOk = balanceTarget === null
      ? await control.send(sent, attachment, consent)
      : await control.send(sent, attachment, consent, balanceTarget);
    // Erst nach Erfolg leeren, und nur, wenn seither nichts Neues getippt wurde.
    if (sentOk) {
      if (latestText.current === sent) onText('');
    }
  };

  // Umsätze und Beträge brauchen eine eigene Freigabe; ohne Anhang reicht die für Nachrichten.
  const consented = view !== null && (balance !== null
    ? view.consent.balances
    : attachment ? view.consent.rows : view.consent.message);

  const submit = (byKey: boolean) => {
    if (!ready) return;
    if (consented) void send(false);
    else setPicker({ consent: balance !== null ? 'balances' : attachment ? 'rows' : 'message', instant: byKey });
  };

  const asking = picker !== null && picker.consent !== null && !consented;
  // Kommen während der kurzen Rückfrage Umsätze dazu, braucht es die Auswahl.
  const confirming = asking && picker.consent === 'message' && !attachment;
  const answers = { allowed: ready, onCancel: () => close(true), onAllow: () => void send(true) };

  // Die Anzahl hängt nicht am Text: bis die neue Vorschau da ist, bleibt die letzte stehen.
  const count = (current ?? latest)?.count ?? null;
  const lineText = t(count === 1 ? 'assistant.balance.lineOne' : 'assistant.balance.line', {
    account: balance?.accountName ?? t('assistant.balance.allAccounts'),
    month: balance ? monthLabel(balance.month) : '',
    n: count ?? '…',
    amounts: t(obscure ? 'assistant.balance.amounts.obscured' : 'assistant.balance.amounts.real'),
  });

  return (
    <div className="as-foot" ref={foot}>
      {control.error !== null && <p className="hint warn as-note" role="alert">{control.error}</p>}
      {shown?.error && <p className="hint warn as-note" role="alert">{shown.error}</p>}
      {current?.tooLarge && (
        <p className="hint warn as-note">{t('assistant.balance.tooLarge', { n: current.count, limit: current.limit })}</p>
      )}
      {current !== null && current.outgoingText !== '' && current.outgoingText !== text && (
        <div className="as-outgoing">
          <span className="hint">{t('assistant.balance.outgoing')}</span>
          <p>{current.outgoingText}</p>
        </div>
      )}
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
          {balance !== null ? (
            <>
              <button
                ref={trigger}
                type="button"
                className="as-scope"
                aria-haspopup="dialog"
                aria-expanded={picker !== null}
                onClick={(e) => setPicker(picker ? null : { consent: null, instant: e.detail === 0 })}
              >
                <Icon name="lock" />
                <span className="as-val">{lineText}</span>
                <Icon name="chevron" className="icon as-chev" />
              </button>
              <button
                type="button"
                className="btn as-balance-remove"
                onClick={() => { setPicker(null); onBalance(null); }}
              >
                {t('assistant.balance.remove')}
              </button>
            </>
          ) : step === null ? <IdleHint /> : (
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
        open={open && picker !== null && !confirming && (balance !== null || scope !== null)}
        instant={picker?.instant}
        className="as-scope-pop"
        origin="24% 100%"
        role="dialog"
        label={t(balance !== null ? 'assistant.balance.title' : 'assistant.scope.title')}
      >
        {balance !== null ? (
          <BalancePopover
            subject={balance}
            preview={latest}
            fresh={current !== null}
            obscure={obscure}
            locked={locked}
            namesSent={view?.balance.namesSent ?? false}
            onFrom={(from) => onBalance({ ...balance, from })}
            onObscure={(on) => control.setObscure(on)}
            consent={asking ? answers : null}
          />
        ) : scope && (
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
