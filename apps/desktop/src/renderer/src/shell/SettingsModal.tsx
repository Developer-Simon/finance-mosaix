import { useEffect, useState } from 'react';
import type { MosaixBridge, Theme } from '../../../preload/index';
import { setLocale, t, useLocale, type Locale } from '../i18n';
import { Modal } from '../ui/Modal';
import { Segmented, type Choice } from '../ui/Segmented';
import { withThemeTransition } from '../ui/themeTransition';

type Props = {
  open: boolean;
  onClose(): void;
  bridge: Pick<MosaixBridge, 'getSettings' | 'setTheme'>;
};

const LOCALES: Choice<Locale>[] = [
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
];

export function SettingsModal({ open, onClose, bridge }: Props) {
  const locale = useLocale();
  const [theme, setTheme] = useState<Theme>('system');
  const [dataDir, setDataDir] = useState('');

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
