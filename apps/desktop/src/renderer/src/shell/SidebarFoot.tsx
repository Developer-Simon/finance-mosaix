import { t, useLocale } from '../i18n';
import { Icon } from './icons';

type Props = {
  bookName: string;
  encrypted: boolean;
  onSettings(): void;
};

export function SidebarFoot({ bookName, encrypted, onSettings }: Props) {
  useLocale();
  return (
    <div className="foot">
      <span className="dot" />
      <span className="name">{t('source.local', { name: bookName })}</span>
      {encrypted && (
        <span className="lock" role="img" aria-label={t('source.encrypted')} title={t('source.encrypted')}>
          <Icon name="lock" />
        </span>
      )}
      <button type="button" className="btn icon-only" aria-label={t('settings.open')} onClick={onSettings}>
        <Icon name="gear" />
      </button>
    </div>
  );
}
