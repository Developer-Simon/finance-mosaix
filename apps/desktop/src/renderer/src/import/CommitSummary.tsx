// Gemeinsame Ansicht des letzten Schritts für Excel- und PDF-Import: Karte mit Kacheln und Abschluss mit Häkchen.
import type { CSSProperties, ReactNode } from 'react';
import { t } from '../i18n';
import { Icon, type IconName } from '../shell/icons';
import { AnimatedNumber } from '../ui/AnimatedNumber';

export interface CommitTile {
  key: string;
  /** Farbklasse der Kachel; ohne Angabe gilt `key`. */
  tone?: string;
  icon: IconName;
  value: number;
  label: string;
}

export function CommitCard({ source, tiles, changes, busy, error, onBack, onCommit }: {
  /** Name der importierten Datei unter der Überschrift. */
  source: string;
  tiles: CommitTile[];
  changes: number;
  busy: boolean;
  error: string | null;
  onBack?(): void;
  onCommit(): void;
}) {
  return (
    <div className="commit">
      <header className="commit-head">
        <span className="dlg-badge" aria-hidden="true"><Icon name="import" /></span>
        <div>
          <h2>{t('import.readyTitle')}</h2>
          <p>{source}</p>
        </div>
      </header>
      <ul className="commit-tiles" aria-label={t('import.summaryLabel')}>
        {tiles.map((tile, index) => (
          <li key={tile.key} className={`tile ${tile.tone ?? tile.key}${tile.value === 0 ? ' zero' : ''}`} style={{ '--i': index } as CSSProperties}>
            <Icon name={tile.icon} />
            <strong><AnimatedNumber value={tile.value} format={String} /></strong>
            <span>{tile.label}</span>
          </li>
        ))}
      </ul>
      <p className="commit-note"><Icon name="info" />{t('import.commitNote')}</p>
      {error && <p className="import-error" role="alert">{error}</p>}
      <div className="commit-actions">
        {onBack && <button type="button" className="btn" disabled={busy} onClick={onBack}>{t('import.back')}</button>}
        <button type="button" className="btn primary with-icon commit-go" disabled={busy} onClick={onCommit}>
          <Icon name="check" />{t('import.commit', { n: changes })}
        </button>
      </div>
    </div>
  );
}

export function CommitDone({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="commit commit-done">
      <svg className="commit-check" viewBox="0 0 52 52" aria-hidden="true">
        <circle cx="26" cy="26" r="24" />
        <path d="M15 27l8 8 14-16" />
      </svg>
      <p className="import-done">{t('import.done')}</p>
      {children}
      {actions && <div className="commit-actions">{actions}</div>}
    </div>
  );
}
