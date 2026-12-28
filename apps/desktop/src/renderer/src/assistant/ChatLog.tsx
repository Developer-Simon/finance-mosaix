import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { BalanceFix } from '@mosaix/core/assistant';
import type { ConversationEntry } from '../api/assistant';
import { t } from '../i18n';
import { counted } from './fields';
import { FixCard } from './FixCard';
import { ReplyText } from './replyText';
import { SentEntry } from './SentEntry';
import { SetupGuide } from './SetupGuide';
import type { AssistantControl } from './useAssistant';

const NEAR_END = 40;

/** Was am Ende des Verlaufs steht: höchstens ein Zustand. */
function EndState({ control, enableRef }: { control: AssistantControl; enableRef: RefObject<HTMLButtonElement> }) {
  const view = control.view;
  if (!view) return null;
  const { status, entries } = view;
  if (!status.available) return <p className="hint as-state">{t('assistant.unavailable')}</p>;
  if (!status.enabled) {
    return (
      <div className="as-setup as-state">
        <h3>{t('assistant.off.title')}</h3>
        <p>{t('assistant.off.text')}</p>
        <button ref={enableRef} type="button" className="btn primary" onClick={() => void control.setEnabled(true)}>
          {t('assistant.off.button')}
        </button>
      </div>
    );
  }
  if (status.connection.state !== 'ready') {
    return <SetupGuide status={status} onModel={(model) => void control.setModel(model)} />;
  }
  if (view.busy) {
    const last = [...entries].reverse().find((e) => e.type === 'user');
    const fetched = entries.some((e) => e.type === 'sent' && e.messageId === last?.id);
    return (
      <>
        <div className="as-working">
          <i />
          {fetched ? t('assistant.working') : t('assistant.waiting', { name: status.connection.name ?? '' })}
        </div>
        {control.stalled && <p className="hint">{t('assistant.stalled')}</p>}
      </>
    );
  }
  return entries.length === 0 ? <p className="hint as-state">{t('assistant.ready')}</p> : null;
}

function Entry({ entry, control, onFix }: { entry: ConversationEntry; control: AssistantControl; onFix?(fix: BalanceFix, id: string): void }): ReactNode {
  if (entry.type === 'user') return <div className="as-msg-me">{entry.text}</div>;
  if (entry.type === 'sent') return <SentEntry payload={entry.payload} tool={entry.tool} />;
  if (entry.type === 'cancelled') return <div className="hint">{t('assistant.cancelled')}</div>;
  if (entry.type === 'remembered') {
    const kept = control.view?.memory.some((note) => note.id === entry.noteId);
    return (
      <div className="as-msg-ai">
        <p className="hint">{t('assistant.memory.remembered', { text: entry.text })}</p>
        {kept ? (
          <button type="button" className="btn" onClick={() => void control.forget(entry.noteId)}>
            {t('assistant.memory.undo')}
          </button>
        ) : (
          <p className="hint">{t('assistant.memory.removed')}</p>
        )}
      </div>
    );
  }
  if (entry.type === 'fix') {
    return <FixCard entry={entry} busy={control.view?.busy ?? false} onOpen={() => onFix?.(entry.fix, entry.id)} />;
  }
  return (
    <div className="as-msg-ai">
      <ReplyText text={entry.text} values={entry.values} />
      {entry.discarded && <p className="hint">{t('assistant.discarded')}</p>}
      {!entry.discarded && entry.suggestionCount > 0 && (
        <p className="hint">{counted('assistant.suggested', entry.suggestionCount)}</p>
      )}
      {!entry.discarded && control.view?.discardable.includes(entry.messageId) && (
        <button type="button" className="btn" onClick={() => control.discard(entry.messageId)}>
          {t('assistant.discard')}
        </button>
      )}
    </div>
  );
}

export function ChatLog({ control, enableRef, onFix }: {
  control: AssistantControl;
  enableRef: RefObject<HTMLButtonElement>;
  onFix?(fix: BalanceFix, id: string): void;
}) {
  const entries = control.view?.entries ?? [];
  const log = useRef<HTMLDivElement>(null);
  // Stand vor der Änderung: wachsender Inhalt löst kein scroll-Ereignis aus.
  const nearEnd = useRef(true);
  const own = useRef(0);
  const ownCount = entries.filter((e) => e.type === 'user').length;

  useLayoutEffect(() => {
    const el = log.current!;
    // Ohne Verlauf bleibt der Anfang stehen: die Einrichtung beginnt oben mit der Erklärung.
    if (entries.length > 0 && (nearEnd.current || ownCount > own.current)) {
      el.scrollTop = el.scrollHeight;
      nearEnd.current = true;
    }
    own.current = ownCount;
  }, [entries.length, ownCount, control.view?.busy, control.stalled]);

  return (
    <div
      ref={log}
      className="as-log"
      aria-live="polite"
      onScroll={(e) => {
        const el = e.currentTarget;
        nearEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_END;
      }}
    >
      {entries.map((entry, i) => <Entry key={`${entry.type}-${i}`} entry={entry} control={control} onFix={onFix} />)}
      <EndState control={control} enableRef={enableRef} />
    </div>
  );
}
