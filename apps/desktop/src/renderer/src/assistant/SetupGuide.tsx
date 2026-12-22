import { useEffect, useState } from 'react';
import type { AssistantModel, AssistantStatus } from '../api/assistant';
import { Segmented } from '../ui/Segmented';
import { t } from '../i18n';

const MODELS: readonly AssistantModel[] = ['haiku', 'sonnet', 'opus'];
const COPIED_MS = 1500;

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
  const [agent, setAgent] = useState<'code' | 'desktop'>('code');
  return (
    <div className="as-setup as-state">
      <h3>{t('assistant.setup.title')}</h3>
      <p>{t('assistant.setup.text')}</p>
      <Segmented
        label={t('assistant.setup.title')}
        value={agent}
        choices={[{ value: 'code', label: 'Claude Code' }, { value: 'desktop', label: 'Claude Desktop' }]}
        onChange={(value) => setAgent(value === 'desktop' ? 'desktop' : 'code')}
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
    </div>
  );
}
