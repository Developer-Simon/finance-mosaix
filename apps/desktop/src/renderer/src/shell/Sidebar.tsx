import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
  const asideRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ y: number; h: number } | null>(null);
  const [animate, setAnimate] = useState(false);

  // Der Auswahlbalken gleitet per transform zum aktiven Eintrag. Die Navigation selbst bleibt sofort.
  useLayoutEffect(() => {
    const el = asideRef.current?.querySelector<HTMLElement>('.nav[aria-current="page"]');
    if (!el) return;
    setIndicator({ y: el.offsetTop, h: el.offsetHeight });
  }, [active]);

  // Beim ersten Messen springt der Balken an seinen Platz, erst danach wird animiert.
  useLayoutEffect(() => {
    if (indicator && !animate) {
      const id = requestAnimationFrame(() => setAnimate(true));
      return () => cancelAnimationFrame(id);
    }
  }, [indicator, animate]);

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
    <aside className="sidebar" ref={asideRef}>
      <span
        className="nav-indicator"
        aria-hidden="true"
        data-animate={animate ? 'on' : 'off'}
        style={indicator ? { height: indicator.h, transform: `translateY(${indicator.y}px)`, opacity: 1 } : undefined}
      />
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
