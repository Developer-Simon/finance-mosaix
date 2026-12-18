import type { ReactNode } from 'react';
import { t } from '../i18n';
import { Logo } from './Logo';
import { NAV, type ScreenId } from './nav';

type Props = {
  active: ScreenId;
  onNavigate: (id: ScreenId) => void;
  bookSwitcher: ReactNode;
};

const GROUP_LABELS = { analysis: 'nav.group.analysis', data: 'nav.group.data' } as const;

export function Sidebar({ active, onNavigate, bookSwitcher }: Props) {
  const items = (group: 'main' | 'analysis' | 'data') =>
    NAV.filter((n) => n.group === group).map((n) => (
      <button
        key={n.id}
        type="button"
        className="nav"
        aria-current={active === n.id ? 'page' : undefined}
        onClick={() => onNavigate(n.id)}
      >
        {t(n.labelKey)}
      </button>
    ));

  return (
    <aside className="sidebar">
      <div className="brand">
        <Logo />
        <div className="word">
          finance <span>mosaix</span>
        </div>
      </div>
      {bookSwitcher}
      {items('main')}
      <div className="nav-label">{t(GROUP_LABELS.analysis)}</div>
      {items('analysis')}
      <div className="nav-label">{t(GROUP_LABELS.data)}</div>
      {items('data')}
    </aside>
  );
}
