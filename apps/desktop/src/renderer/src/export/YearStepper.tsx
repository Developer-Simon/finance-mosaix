import { useState } from 'react';
import { t } from '../i18n';

/** Blättert durch die angebotenen Jahre. Per Tastatur ausgelöst wechselt die Zahl ohne Bewegung. */
export function YearStepper({ years, value, onChange }: {
  years: number[];
  value: number;
  onChange(year: number): void;
}) {
  const [instant, setInstant] = useState(false);
  const index = years.indexOf(value);

  const step = (delta: -1 | 1, byKey: boolean) => {
    const next = years[index + delta];
    if (next === undefined) return;
    setInstant(byKey);
    onChange(next);
  };

  return (
    <div className="year-stepper" role="group" aria-label={t('export.year')} data-instant={instant || undefined}>
      <button type="button" aria-label={t('export.year.prev')} disabled={index <= 0} onClick={(e) => step(-1, e.detail === 0)}>
        <svg viewBox="0 0 8 12" aria-hidden="true"><path d="M6 1L1.5 6L6 11" /></svg>
      </button>
      {/* Alle Jahre liegen übereinander; die Position zum gewählten Jahr bestimmt die Richtung, auch beim Umkehren. */}
      <span className="year-window" aria-live="polite">
        {years.map((year) => (
          <span key={year} data-pos={Math.sign(year - value)} aria-hidden={year !== value || undefined}>{year}</span>
        ))}
      </span>
      <button type="button" aria-label={t('export.year.next')} disabled={index >= years.length - 1} onClick={(e) => step(1, e.detail === 0)}>
        <svg viewBox="0 0 8 12" aria-hidden="true"><path d="M2 1L6.5 6L2 11" /></svg>
      </button>
    </div>
  );
}
