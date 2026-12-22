import { useEffect, useState } from 'react';
import type { AssistantModel, AssistantStatus } from '../api/assistant';
import { Segmented } from '../ui/Segmented';
import { t } from '../i18n';
import { OTHER_AGENTS, serverEntry, snippet } from './otherAgents';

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

function OtherAgents({ config }: { config: string }) {
  const [agent, setAgent] = useState(OTHER_AGENTS[0]!);
  const entry = serverEntry(config);
  const env = entry ? Object.entries(entry.env).map(([key, value]) => `${key}=${value}`).join('\n') : '';
  return (
    <>
      <label>
        {t('assistant.setup.other.agent')}
        <select value={agent.id} onChange={(e) => setAgent(OTHER_AGENTS.find((a) => a.id === e.target.value) ?? agent)}>
          {OTHER_AGENTS.map((a) => <option key={a.id} value={a.id}>{a.name || t('assistant.setup.other.generic')}</option>)}
        </select>
      </label>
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

export function SetupGuide({ status, onModel }: {
  status: AssistantStatus;
  onModel(model: AssistantModel | null): void;
}) {
  const [agent, setAgent] = useState<'code' | 'desktop' | 'other'>('code');
  return (
    <div className="as-setup as-state">
      <h3>{t('assistant.setup.title')}</h3>
      <p>{t('assistant.setup.text')}</p>
      <Segmented<'code' | 'desktop' | 'other'>
        label={t('assistant.setup.title')}
        value={agent}
        choices={[
          { value: 'code', label: 'Claude Code' },
          { value: 'desktop', label: 'Claude Desktop' },
          { value: 'other', label: t('assistant.setup.other') },
        ]}
        onChange={setAgent}
      />
      {agent === 'code' && status.startCommand !== null && (
        <>
          <b>{t('assistant.setup.code.step')}</b>
          {/* Natives Menü: ein schwebendes läge wegen backdrop-filter der Fläche falsch. */}
          <label>
            {t('assistant.model.label')}
            <select
              value={status.model ?? ''}
              onChange={(e) => onModel(MODELS.find((m) => m === e.target.value) ?? null)}
            >
              {MODELS.map((m) => <option key={m} value={m}>{t(`assistant.model.${m}`)}</option>)}
              <option value="">{t('assistant.model.none')}</option>
            </select>
          </label>
          <Command text={status.startCommand} />
          <small>{t('assistant.setup.code.note')} {t('assistant.setup.history')}</small>
        </>
      )}
      {agent === 'desktop' && status.desktop !== null && (
        <>
          <ol>
            <li><b>{t('assistant.setup.desktop.config')}</b><Command key="config" text={status.desktop.config} /></li>
            <li><b>{t('assistant.setup.desktop.prompt')}</b><Command key="prompt" text={status.desktop.prompt} /></li>
          </ol>
          <small>{t('assistant.setup.desktop.note')} {t('assistant.setup.history')}</small>
        </>
      )}
      {agent === 'other' && status.desktop !== null && <OtherAgents config={status.desktop.config} />}
    </div>
  );
}
