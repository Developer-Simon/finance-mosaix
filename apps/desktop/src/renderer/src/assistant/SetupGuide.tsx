import { useEffect, useState, type ReactNode } from 'react';
import type { AssistantModel, AssistantStatus } from '../api/assistant';
import { Icon } from '../shell/icons';
import { Segmented } from '../ui/Segmented';
import { t } from '../i18n';
import { OTHER_AGENTS, serverEntry, snippet, type OtherAgent, type OtherAgentId } from './otherAgents';

const MODELS: readonly AssistantModel[] = ['haiku', 'sonnet', 'opus'];
const COPIED_MS = 1500;

/** Startsatz für beliebige Agenten: Werkzeugnamen ohne die Vorsilbe von Claude. Anweisung an den Agenten, daher nicht übersetzt. */
const OTHER_PROMPT = 'Operate the chat of the app Finance mosaix with the tools of the MCP server finance-mosaix: call wait_for_message right away, answer each message with send_reply, then wait again. If there is no message yet, call wait_for_message again. Never run two waits at once. Stop when the chat session has ended. Use only the MCP tools, no terminal and no files. If the tools are missing, say so and stop.';

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  // Schlägt das Kopieren fehl, bleibt der Text zum Markieren stehen.
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {});
  };

  return (
    <div className="as-cmd">
      <code>{text}</code>
      <button type="button" className="btn" onClick={copy}>{t(copied ? 'assistant.copied' : 'assistant.copy')}</button>
    </div>
  );
}

function AgentSetup({ agent, config }: { agent: OtherAgent; config: string }) {
  const entry = serverEntry(config);
  const env = entry ? Object.entries(entry.env).map(([key, value]) => `${key}=${value}`).join('\n') : '';
  return (
    <>
      {agent.id === 'lmstudio' && <p>{t('assistant.setup.other.local')}</p>}
      <ol>
        <li>
          <b>{agent.file ? t('assistant.setup.other.file', { file: agent.file }) : t('assistant.setup.other.config')}</b>
          <Command text={snippet(agent, config)} />
          <small>{t('assistant.setup.other.merge')}</small>
          {entry && (
            <details>
              <summary>{t('assistant.setup.other.fields')}</summary>
              <span>{t('assistant.setup.other.command')}</span>
              <Command text={entry.command} />
              <span>{t('assistant.setup.other.args')}</span>
              <Command text={entry.args.join('\n')} />
              {env !== '' && (
                <>
                  <span>{t('assistant.setup.other.env')}</span>
                  <Command text={env} />
                </>
              )}
            </details>
          )}
        </li>
        <li><b>{t('assistant.setup.other.prompt')}</b><Command text={OTHER_PROMPT} /></li>
      </ol>
      <small>{t('assistant.setup.other.note')} {t('assistant.setup.history')}</small>
    </>
  );
}

/** Claude: Terminal (Claude Code) und Desktop-App unter einem Eintrag. */
function ClaudeSetup({ status, onModel }: SetupProps) {
  const [way, setWay] = useState<'code' | 'desktop'>('code');
  const model = status.model ?? 'none';
  return (
    <>
      <Segmented<'code' | 'desktop'>
        label={t('assistant.setup.claude.way')}
        value={way}
        choices={[
          { value: 'code', label: t('assistant.setup.claude.code') },
          { value: 'desktop', label: t('assistant.setup.claude.desktop') },
        ]}
        onChange={setWay}
      />
      {way === 'code' && status.startCommand !== null && (
        <div className="as-way">
          <span className="as-label">{t('assistant.model.label')}</span>
          <Segmented<AssistantModel | 'none'>
            label={t('assistant.model.label')}
            value={model}
            choices={[...MODELS, 'none' as const].map((m) => ({ value: m, label: t(`assistant.model.${m}`) }))}
            onChange={(m) => onModel(m === 'none' ? null : m)}
          />
          <small className="as-hint">{t(`assistant.model.hint.${model}`)}</small>
          <b>{t('assistant.setup.code.step')}</b>
          <Command text={status.startCommand} />
          <small>{t('assistant.setup.claude.code.cost')} {t('assistant.setup.code.note')} {t('assistant.setup.history')}</small>
        </div>
      )}
      {way === 'desktop' && status.desktop !== null && (
        <div className="as-way">
          <ol>
            <li><b>{t('assistant.setup.desktop.config')}</b><Command key="config" text={status.desktop.config} /></li>
            <li><b>{t('assistant.setup.desktop.prompt')}</b><Command key="prompt" text={status.desktop.prompt} /></li>
          </ol>
          <small>{t('assistant.setup.claude.desktop.cost')} {t('assistant.setup.desktop.note')} {t('assistant.setup.history')}</small>
        </div>
      )}
    </>
  );
}

/** Aufklappbare Zeile. Geschlossener Inhalt bleibt fürs Zuklappen stehen, ist aber unsichtbar und nicht erreichbar. */
function Program({ id, name, cost, open, onToggle, children }: {
  id: string;
  name: string;
  cost: string;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  const body = `as-program-${id}`;
  // Erst beim ersten Öffnen aufbauen: verdeckte Anleitungen gehören nicht in die Seite.
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);
  return (
    <li className="as-program" data-open={open}>
      <button type="button" aria-expanded={open} aria-controls={body} onClick={onToggle}>
        <span className="as-program-name">{name}</span>
        <span className="as-program-cost">{cost}</span>
        <Icon name="chevron" className="icon as-chev" />
      </button>
      <div
        id={body}
        className="as-program-body"
        aria-hidden={!open}
        onTransitionEnd={(e) => {
          // Klappt eine Zeile darüber zu, kann die gewählte aus dem Blick rutschen.
          if (open && e.target === e.currentTarget && e.propertyName === 'grid-template-rows') {
            e.currentTarget.parentElement?.scrollIntoView?.({ block: 'nearest' });
          }
        }}
      >
        <div>{used && <div className="as-program-content">{children}</div>}</div>
      </div>
    </li>
  );
}

interface SetupProps {
  status: AssistantStatus;
  onModel(model: AssistantModel | null): void;
}

export function SetupGuide({ status, onModel }: SetupProps) {
  const [open, setOpen] = useState<'claude' | OtherAgentId | null>('claude');
  const toggle = (id: 'claude' | OtherAgentId) => setOpen((current) => (current === id ? null : id));
  const config = status.desktop?.config;
  return (
    <div className="as-setup as-state">
      <h3>{t('assistant.setup.title')}</h3>
      <p>{t('assistant.setup.mcp')}</p>
      <p>{t('assistant.setup.text')}</p>
      <ul className="as-programs" aria-label={t('assistant.setup.programs')}>
        <Program id="claude" name="Claude" cost={t('assistant.cost.claude')} open={open === 'claude'} onToggle={() => toggle('claude')}>
          <ClaudeSetup status={status} onModel={onModel} />
        </Program>
        {config !== undefined && OTHER_AGENTS.map((agent) => (
          <Program
            key={agent.id}
            id={agent.id}
            name={agent.name || t('assistant.setup.other.generic')}
            cost={t(`assistant.cost.${agent.id}`)}
            open={open === agent.id}
            onToggle={() => toggle(agent.id)}
          >
            <AgentSetup agent={agent} config={config} />
          </Program>
        ))}
      </ul>
      <small>{t('assistant.cost.note')}</small>
    </div>
  );
}
