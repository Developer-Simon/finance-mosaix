import { useState, type ReactNode } from 'react';
import { t, useLocale } from '../i18n';
import { Placeholder } from '../screens/Placeholder';
import { Sidebar } from './Sidebar';
import { NAV, type ScreenId } from './nav';

export function AppShell({ bookSwitcher }: { bookName: string; bookSwitcher: ReactNode }) {
  useLocale();
  const [active, setActive] = useState<ScreenId>('overview');
  const current = NAV.find((n) => n.id === active) ?? NAV[0]!;
  const title = t(current.labelKey);

  return (
    <div className="window">
      <Sidebar active={active} onNavigate={setActive} bookSwitcher={bookSwitcher} />
      <main>
        <div className="toolbar">
          <h1>{title}</h1>
        </div>
        <div className="content">
          <Placeholder screen={title} />
        </div>
      </main>
    </div>
  );
}
