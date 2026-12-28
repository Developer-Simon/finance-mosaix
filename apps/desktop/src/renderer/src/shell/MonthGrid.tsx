import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { getLocale, t } from '../i18n';

export const toMonthKey = (year: number, mon: number) => `${year}-${String(mon).padStart(2, '0')}`;
export const parseMonth = (month: string) => month.split('-').map(Number) as [number, number];
const intlLocale = () => (getLocale() === 'de' ? 'de-DE' : 'en-US');
export const formatMonth = (month: string, options: Intl.DateTimeFormatOptions) => {
  const [year, mon] = parseMonth(month);
  return new Intl.DateTimeFormat(intlLocale(), options).format(new Date(year, mon - 1, 1));
};

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };

/** Jahreszeile und 3×4-Raster der Monate mit Pfeiltasten-Navigation. Monate in `filled` tragen einen Punkt. */
export function MonthGrid({ month, filled, onPick, autoFocus = false }: {
  month: string;
  filled: ReadonlySet<string>;
  onPick(month: string): void;
  autoFocus?: boolean;
}) {
  const [focused, setFocused] = useState(month);
  const grid = useRef<HTMLDivElement>(null);
  // Nur nach Öffnen und Pfeiltasten im Raster springt der Fokus, nicht beim Blättern mit ‹ ›.
  const focusPending = useRef(autoFocus);
  const year = parseMonth(focused)[0];
  // Richtung des letzten Jahreswechsels mit der Maus; 0: per Tastatur, ohne Bewegung.
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    if (!focusPending.current) return;
    const target = grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]');
    if (!target) return;
    focusPending.current = false;
    target.focus();
  });

  const move = (delta: number) => {
    const [y, m] = parseMonth(focused);
    const total = y * 12 + (m - 1) + delta;
    focusPending.current = true;
    setSlide(0);
    setFocused(toMonthKey(Math.floor(total / 12), (total % 12) + 1));
  };

  const onGridKey = (e: KeyboardEvent) => {
    const step = STEPS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    move(step);
  };

  const stepYear = (delta: number, byKey: boolean) => {
    setSlide(byKey ? 0 : delta);
    setFocused(toMonthKey(year + delta, parseMonth(focused)[1]));
  };

  return (
    <>
      <div className="date-head">
        <button type="button" className="date-nav" aria-label={t('month.prevYear')} onClick={(e) => stepYear(-1, e.detail === 0)}>‹</button>
        <span aria-live="polite">{year}</span>
        <button type="button" className="date-nav" aria-label={t('month.nextYear')} onClick={(e) => stepYear(1, e.detail === 0)}>›</button>
      </div>
      <div
        key={year}
        className={`month-grid${slide === 0 ? '' : ' slide'}`}
        style={{ '--from': `${slide * 14}px` } as CSSProperties}
        ref={grid}
        onKeyDown={onGridKey}
      >
        {Array.from({ length: 12 }, (_, i) => toMonthKey(year, i + 1)).map((key) => {
          const full = formatMonth(key, { month: 'long', year: 'numeric' });
          const hasData = filled.has(key);
          return (
            <button
              key={key}
              type="button"
              className={hasData ? 'filled' : undefined}
              tabIndex={key === focused ? 0 : -1}
              aria-current={key === month ? 'date' : undefined}
              aria-label={hasData ? t('month.withData', { month: full }) : full}
              onClick={() => onPick(key)}
            >
              {formatMonth(key, { month: 'short' })}
            </button>
          );
        })}
      </div>
    </>
  );
}
