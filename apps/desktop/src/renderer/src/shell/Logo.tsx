import { t } from '../i18n';

export function Logo() {
  return (
    <svg viewBox="0 0 64 64" width="24" height="24" role="img" aria-label={t('brand.label')}>
      <rect x="4" y="4" width="16" height="16" rx="2" fill="#4F46E5" />
      <rect x="4" y="24" width="16" height="16" rx="2" fill="#6366F1" />
      <rect x="4" y="44" width="16" height="16" rx="2" fill="#4F46E5" />
      <rect x="44" y="4" width="16" height="16" rx="2" fill="#818CF8" />
      <rect x="44" y="24" width="16" height="16" rx="2" fill="#6366F1" />
      <rect x="44" y="44" width="16" height="16" rx="2" fill="#818CF8" />
      <path d="M24 4H40L32 30Z" fill="#EC4899" />
    </svg>
  );
}
