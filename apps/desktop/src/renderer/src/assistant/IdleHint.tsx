import { Icon } from '../shell/icons';
import { t } from '../i18n';

/** Steht außerhalb des Auszugs-Imports anstelle der Datenauswahl; bewegt wird nur der Pfeil. */
export function IdleHint() {
  return (
    <details className="as-idle">
      <summary>
        <Icon name="chevron" className="icon as-chev" />
        <span>{t('assistant.idle.title')}</span>
      </summary>
      <p>{t('assistant.idle.text')}</p>
    </details>
  );
}
