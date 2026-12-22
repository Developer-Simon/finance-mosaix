import { useEffect, useState } from 'react';
import type { MosaixBridge, Theme } from '../../../preload/index';
import { setLocale, t, useLocale, type Locale } from '../i18n';
import type { AssistantControl } from '../assistant/useAssistant';
import { Modal } from '../ui/Modal';
import { Segmented, type Choice } from '../ui/Segmented';
import { Switch } from '../ui/Switch';
import { withThemeTransition } from '../ui/themeTransition';

type Props = {
  open: boolean;
  onClose(): void;
  bridge: Pick<MosaixBridge, 'getSettings' | 'setTheme'>;
  assistant?: Pick<AssistantControl, 'view' | 'start' | 'setEnabled' | 'setKeepCacheWarm' | 'forget'>;
  assistantShown?: boolean;
  onAssistantShown?(shown: boolean): void;
};

const LOCALES: Choice<Locale>[] = [
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
];

/** JJJJ-MM-TT als Ortsdatum, damit die Zeitzone den Tag nicht verschiebt. */
function noteDate(created: string, locale: Locale): string {
  const [year, month, day] = created.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date(year!, month! - 1, day));
}

export function SettingsModal({ open, onClose, bridge, assistant, assistantShown = true, onAssistantShown }: Props) {
  const locale = useLocale();
  const [theme, setTheme] = useState<Theme>('system');
  const [dataDir, setDataDir] = useState('');
  const start = assistant?.start;
  // Ohne geladene Ansicht ist unbekannt, ob es Notizen gibt.
  const notes = assistant?.view?.memory;

  // Der Assistent startet erst, wenn sein Einstellungsdialog geöffnet wird.
  useEffect(() => {
    if (open) start?.();
  }, [open, start]);

  // Die Bridge wird nur bei geöffnetem Dialog angefasst; so bleibt die Shell ohne Bridge (Tests) lauffähig.
  useEffect(() => {
    if (!open) return;
    let current = true;
    async function load() {
      try {
        const settings = await bridge.getSettings();
        if (!current) return;
        setTheme(settings.theme);
        setDataDir(settings.dataDir);
      } catch {
        // Ohne Antwort bleiben die Standardwerte stehen.
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [open, bridge]);

  const chooseTheme = (next: Theme) => {
    const previous = theme;
    setTheme(next);
    withThemeTransition(() => bridge.setTheme(next)).catch(() => setTheme(previous));
  };

  const themeChoices: Choice<Theme>[] = [
    { value: 'system', label: t('settings.theme.system') },
    { value: 'light', label: t('settings.theme.light') },
    { value: 'dark', label: t('settings.theme.dark') },
  ];

  return (
    <Modal open={open} onClose={onClose} label={t('settings.title')} className="settings-dialog">
      <h2>{t('settings.title')}</h2>
      <section>
        <h3>{t('settings.appearance')}</h3>
        <Segmented<Theme> label={t('settings.appearance')} value={theme} choices={themeChoices} onChange={chooseTheme} />
      </section>
      <section>
        <h3>{t('language.label')}</h3>
        <Segmented<Locale> label={t('language.label')} value={locale} choices={LOCALES} onChange={setLocale} />
      </section>
      {assistant && assistant.view?.status.available !== false && (
        <section className="assistant-settings">
          <h3>{t('assistant.settings.label')}</h3>
          {onAssistantShown && (
            <div className="settings-row assistant-row">
              <span className="assistant-label">
                {t('assistant.settings.button')}
                <small className="hint assistant-hint">{t('assistant.settings.buttonHint')}</small>
              </span>
              <Switch label={t('assistant.settings.button')} checked={assistantShown} onChange={onAssistantShown} />
            </div>
          )}
          {assistantShown && (
            <div className="settings-row">
              <span className="hint">{t('assistant.settings.hint')}</span>
              {/* Ein Fehler zeigt der Assistent selbst; der Schalter folgt der letzten Antwort. */}
              <Switch
                label={t('assistant.settings.label')}
                checked={assistant.view?.status.enabled === true}
                onChange={(on) => void assistant.setEnabled(on).catch(() => {})}
              />
            </div>
          )}
          {assistantShown && assistant.view?.status.enabled === true && (
            <div className="settings-row assistant-row">
              <span className="assistant-label">
                {t('assistant.settings.keepWarm')}
                <small className="hint assistant-hint">{t('assistant.settings.keepWarmHint')}</small>
              </span>
              <Switch
                label={t('assistant.settings.keepWarm')}
                checked={assistant.view.status.keepCacheWarm}
                onChange={(on) => void assistant.setKeepCacheWarm(on).catch(() => {})}
              />
            </div>
          )}
          {notes && (
            <div className="assistant-notes">
              <h4>{t('assistant.memory.title')}</h4>
              {notes.length === 0 ? (
                <p className="hint">{t('assistant.memory.empty')}</p>
              ) : (
                <ul>
                  {notes.map((note) => (
                    <li key={note.id} className="settings-row">
                      <span className="assistant-label">
                        <span id={`assistant-note-${note.id}`}>{note.text}</span>
                        <small className="hint assistant-hint">{noteDate(note.created, locale)}</small>
                      </span>
                      <button
                        type="button"
                        className="btn"
                        aria-describedby={`assistant-note-${note.id}`}
                        onClick={() => void assistant.forget(note.id)}
                      >
                        {t('assistant.memory.delete')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}
      <section>
        <h3>{t('settings.dataSource')}</h3>
        <div className="settings-row">
          <span>{t('settings.local')}</span>
          <span className="hint settings-path" title={dataDir}><bdi dir="ltr">{dataDir}</bdi></span>
        </div>
        <fieldset disabled>
          <legend>
            {t('settings.db.title')} <span className="badge">{t('settings.db.later')}</span>
          </legend>
          <label>
            {t('settings.db.server')}
            <input type="url" placeholder="https://…" />
          </label>
          <label>
            {t('settings.db.key')}
            <input type="password" />
          </label>
        </fieldset>
      </section>
    </Modal>
  );
}
