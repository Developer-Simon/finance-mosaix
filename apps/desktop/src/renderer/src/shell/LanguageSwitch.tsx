import { getLocale, setLocale, t, useLocale, type Locale } from '../i18n';

const LOCALES: readonly { id: Locale; label: string }[] = [
  { id: 'de', label: 'DE' },
  { id: 'en', label: 'EN' },
];

export function LanguageSwitch() {
  useLocale();
  const current = getLocale();
  return (
    <div className="lang">
      <div className="seg" role="group" aria-label={t('language.label')} data-value={current === 'de' ? '0' : '1'}>
        <span className="thumb" aria-hidden="true" />
        {LOCALES.map((l) => (
          <button key={l.id} type="button" aria-pressed={current === l.id} onClick={() => setLocale(l.id)}>
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}
