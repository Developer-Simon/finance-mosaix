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
      {t('source.local', { name: bookName })}
      {encrypted && (
        <span className="lock" title={t('source.encrypted')}>
          <Icon name="lock" />
        </span>
      )}
      <button type="button" className="btn icon-only" aria-label={t('settings.open')} onClick={onSettings}>
        <Icon name="gear" />
      </button>
    </div>
  );
}
