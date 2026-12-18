import { t } from '../i18n';

export function Placeholder({ screen }: { screen: string }) {
  return <p className="hint">{t('placeholder.text', { screen })}</p>;
}
