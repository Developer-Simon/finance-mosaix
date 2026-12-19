import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ReportsApi } from '../api/reports';
import { getLocale, t, useLocale } from '../i18n';
import { Popover, useDismiss } from '../ui/Popover';

const intlLocale = () => (getLocale() === 'de' ? 'de-DE' : 'en-US');
const toKey = (year: number, mon: number) => `${year}-${String(mon).padStart(2, '0')}`;
const parse = (month: string) => month.split('-').map(Number) as [number, number];
const format = (month: string, options: Intl.DateTimeFormatOptions) => {
  const [year, mon] = parse(month);
  return new Intl.DateTimeFormat(intlLocale(), options).format(new Date(year, mon - 1, 1));
};

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };

/** Monatsname in der Kopfzeile; öffnet ein Raster zum Springen. Monate mit Buchungen tragen einen Punkt. */
export function MonthPicker({ month, onChange, reports }: {
  month: string;
  onChange(month: string): void;
  reports: ReportsApi;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [focused, setFocused] = useState(month);
  const [filled, setFilled] = useState<ReadonlySet<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  // Nur nach Öffnen und Pfeiltasten im Raster springt der Fokus, nicht beim Blättern mit ‹ ›.
  const focusPending = useRef(false);
  const year = parse(focused)[0];

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  useDismiss(open, root, close);

  const show = (byKey: boolean) => {
    setInstant(byKey);
    setFocused(month);
    focusPending.current = true;
    setOpen(true);
    // Bei jedem Öffnen neu: Buchungen und Importe ändern, welche Monate Daten haben.
    reports.months().then(
      (r) => setFilled(new Set(r.months)),
      () => setFilled(new Set()),
    );
  };

  useEffect(() => {
    if (!open || !focusPending.current) return;
    const target = grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]');
    if (!target) return;
    focusPending.current = false;
    target.focus();
  });

  const move = (delta: number) => {
    const [y, m] = parse(focused);
    const total = y * 12 + (m - 1) + delta;
    focusPending.current = true;
    setFocused(toKey(Math.floor(total / 12), (total % 12) + 1));
  };

  const onGridKey = (e: KeyboardEvent) => {
    const step = STEPS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    move(step);
  };

  const stepYear = (delta: number) => setFocused(toKey(year + delta, parse(focused)[1]));

  return (
    <div className="month-picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="btn month-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => (open ? close(false) : show(e.detail === 0))}
      >
        {format(month, { month: 'long', year: 'numeric' })}
      </button>
      <Popover open={open} instant={instant} className="month-popover">
        <div role="dialog" aria-label={t('month.pick')}>
          <div className="year-row">
            <button type="button" className="btn" aria-label={t('month.prevYear')} onClick={() => stepYear(-1)}>‹</button>
            <span aria-live="polite">{year}</span>
            <button type="button" className="btn" aria-label={t('month.nextYear')} onClick={() => stepYear(1)}>›</button>
          </div>
          <div className="month-grid" ref={grid} onKeyDown={onGridKey}>
            {Array.from({ length: 12 }, (_, i) => toKey(year, i + 1)).map((key) => {
              const full = format(key, { month: 'long', year: 'numeric' });
              const hasData = filled.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={hasData ? 'filled' : undefined}
                  tabIndex={key === focused ? 0 : -1}
                  aria-current={key === month ? 'date' : undefined}
                  aria-label={hasData ? t('month.withData', { month: full }) : full}
                  onClick={() => {
                    onChange(key);
                    close(true);
                  }}
                >
                  {format(key, { month: 'short' })}
                </button>
              );
            })}
          </div>
          <p className="month-legend"><span className="dot" aria-hidden="true" />{t('month.legend')}</p>
        </div>
      </Popover>
    </div>
  );
}
