import { useEffect, useState } from 'react';
import type { AssistantModel, AssistantStatus } from '../api/assistant';
import { Segmented } from '../ui/Segmented';
import { t } from '../i18n';

const MODELS: readonly AssistantModel[] = ['haiku', 'sonnet', 'opus'];
const COPIED_MS = 1500;

/** Startsatz für beliebige Agenten: Werkzeugnamen ohne die Vorsilbe von Claude. Anweisung an den Agenten, daher nicht übersetzt. */
const OTHER_PROMPT = 'Operate the chat of the app Finance mosaix with the tools of the MCP server finance-mosaix: call wait_for_message right away, answer each message with send_reply, then wait again. If there is no message yet, call wait_for_message again. Never run two waits at once. Stop when the chat session has ended.';

interface ServerEntry { command: string; args: string[]; env: Record<string, string> }

/** Befehl, Argumente und Umgebung aus dem mcpServers-Eintrag, für Agenten mit eigenen Eingabefeldern. */
function serverEntry(config: string): ServerEntry | null {
  try {
    const parsed = JSON.parse(config) as { mcpServers?: Record<string, Partial<ServerEntry>> };
    const entry = parsed.mcpServers?.['finance-mosaix'];
    if (typeof entry?.command !== 'string') return null;
    return { command: entry.command, args: entry.args ?? [], env: entry.env ?? {} };
  } catch {
    return null;
  }
}

function OtherAgents({ config }: { config: string }) {
  const entry = serverEntry(config);
  const env = entry ? Object.entries(entry.env).map(([key, value]) => `${key}=${value}`).join('\n') : '';
  return (
    <>
      <ol>
        <li>
          <b>{t('assistant.setup.other.config')}</b>
          <Command text={config} />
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
