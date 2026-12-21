import { Icon, type IconName } from '../shell/icons';

/** Kopf der Kontostände-Dialoge: Symbol-Plakette, Titel und eine erklärende Zeile. */
export function DialogHead({ icon, title, subtitle }: { icon: IconName; title: string; subtitle?: string }) {
  return (
    <header className="dlg-head">
      <span className="dlg-badge" aria-hidden="true"><Icon name={icon} /></span>
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
    </header>
  );
}
