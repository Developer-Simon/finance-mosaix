import { useEffect, useReducer, useRef } from 'react';
import type { BalanceFix } from '@mosaix/core/assistant';
import type { Attachment, BalanceSubject } from '../api/assistant';
import { Icon } from '../shell/icons';
import { t } from '../i18n';
import type { ImportStep } from './AssistantContext';
import { ChatLog } from './ChatLog';
import { ClearChat } from './ClearChat';
import { Composer } from './Composer';
import { counted } from './fields';
import { ResizeHandle } from './ResizeHandle';
import type { AssistantControl } from './useAssistant';
import type { AssistantWidth } from './width';

export interface ReviewTarget { attachment: Attachment; count: number }

const MINUTE = 60_000;
const WARN_MS = 10 * MINUTE;

/** Restzeit des Cache-Fensters; rendert jeweils neu, wenn die nächste Minute angebrochen ist. */
function useRemaining(expiresAt: string | null): number | null {
  const [tick, render] = useReducer((n: number) => n + 1, 0);
  const remaining = expiresAt === null ? null : Date.parse(expiresAt) - Date.now();
  useEffect(() => {
    if (expiresAt === null) return;
    const left = Date.parse(expiresAt) - Date.now();
    if (!(left > 0)) return;
    const timer = setTimeout(render, left % MINUTE || MINUTE);
    return () => clearTimeout(timer);
  }, [expiresAt, tick]);
  return remaining;
}

export function AssistantPanel({ open, instant, control, size, review, step, text, onText, balance, onBalance, onFix, onClose }: {
  open: boolean;
  instant: boolean;                                   // per Tastatur geöffnet
  control: AssistantControl;
  size: AssistantWidth;
  review: ReviewTarget | null;
  step: ImportStep | null;                            // null außerhalb des Auszugs-Imports
  text: string;
  onText(text: string): void;
  balance: BalanceSubject | null;                     // Differenzfall für die nächste Nachricht
  onBalance(next: BalanceSubject | null): void;
  onFix(fix: BalanceFix, id: string): void;           // öffnet die Buchung einer Karte; id ist der Eintrag
  onClose(): void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const enable = useRef<HTMLButtonElement>(null);
  const status = control.view?.status;
  const usable = status === undefined || (status.available && status.enabled);
  const connected = status?.enabled === true && status.connection.state === 'ready';
  const stale = connected && status.connection.stale === true;
  const remaining = useRemaining(connected ? status.cacheExpiresAt : null);
  const minutes = remaining === null ? 0 : Math.ceil(remaining / MINUTE);

  // preventScroll: die Fläche ist beim Öffnen noch außerhalb des Fensters.
  useEffect(() => {
    if (open) (input.current ?? enable.current)?.focus({ preventScroll: true });
  }, [open, status?.enabled]);

  let line = '';
  if (status) {
    if (!status.available || !status.enabled) line = t('assistant.status.off');
    else if (!connected) line = t('assistant.status.disconnected');
    else line = t(stale ? 'assistant.status.stale' : 'assistant.status.connected', { name: status.connection.name ?? '' });
  }
  if (remaining !== null && remaining > 0) line += ` · ${t('assistant.cache.left', { n: minutes })}`;

  let cacheHint: string | null = null;
  if (remaining !== null && remaining <= 0) cacheHint = t('assistant.cache.expired');
  else if (remaining !== null && remaining <= WARN_MS && !status!.keepCacheWarm) {
    cacheHint = counted('assistant.cache.soon', minutes);
  }

  return (
    <aside className={instant ? 'assistant instant' : 'assistant'} aria-label={t('assistant.title')}>
      <div className="as-head">
        <div>
          <h2>{t('assistant.title')}</h2>
          <div className={stale ? 'as-status stale' : connected ? 'as-status on' : 'as-status'}>{line}</div>
        </div>
        <div className="as-head-actions">
          {(control.view?.entries.length ?? 0) > 0 && (
            <ClearChat
              active={open}
              onClear={(disconnect) => {
                void control.clear(disconnect);
                // Der Knopf verschwindet mit dem Verlauf.
                input.current?.focus({ preventScroll: true });
              }}
            />
          )}
          <button type="button" className="btn icon-only" aria-label={t('assistant.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
      </div>
      {/* Nach dem Kopf: nur so bleibt der Griff aus dessen Ziehbereich des Fensters ausgenommen. */}
      <ResizeHandle size={size} />
      <ChatLog control={control} enableRef={enable} onFix={onFix} />
      {stale && <p className="hint warn as-cache" role="status">{t('assistant.stale.hint')}</p>}
      {cacheHint !== null && <p className="hint warn as-cache">{cacheHint}</p>}
      {usable && (
        <Composer
          open={open}
          control={control}
          review={review}
          step={step}
          text={text}
          onText={onText}
          inputRef={input}
          balance={balance}
          onBalance={onBalance}
        />
      )}
    </aside>
  );
}
