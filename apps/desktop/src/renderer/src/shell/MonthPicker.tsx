import { useCallback, useRef, useState } from 'react';
import type { ReportsApi } from '../api/reports';
import { t, useLocale } from '../i18n';
import { currentMonth } from '../ledger/shortcuts';
import { Popover, useDismiss } from '../ui/Popover';
import { formatMonth, MonthGrid } from './MonthGrid';

/** Monatsname in der Kopfzeile; öffnet ein Raster zum Springen. Monate mit Buchungen tragen einen Punkt. */
export function MonthPicker({ month, onChange, reports }: {
  month: string;
  onChange(month: string): void;
  reports: ReportsApi;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  // Jeder Öffnen-Vorgang startet das Raster neu beim aktuellen Monat.
  const [session, setSession] = useState(0);
  const [filled, setFilled] = useState<ReadonlySet<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  useDismiss(open, root, close);

  const show = (byKey: boolean) => {
    setInstant(byKey);
    setSession((s) => s + 1);
    setOpen(true);
    // Bei jedem Öffnen neu: Buchungen und Importe ändern, welche Monate Daten haben.
    reports.months().then(
      (r) => setFilled(new Set(r.months)),
      () => setFilled(new Set()),
    );
  };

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
        {formatMonth(month, { month: 'long', year: 'numeric' })}
      </button>
      <Popover open={open} instant={instant} className="month-popover" origin="top center">
        <div role="dialog" aria-label={t('month.pick')}>
          <MonthGrid
            key={session}
            month={month}
            filled={filled}
            autoFocus
            onPick={(key) => {
              onChange(key);
              close(true);
            }}
          />
          <button
            type="button"
            className="date-today"
            onClick={() => {
              onChange(currentMonth());
              close(true);
            }}
          >
            {t('date.today')}
          </button>
          <p className="month-legend"><span className="dot" aria-hidden="true" />{t('month.legend')}</p>
        </div>
      </Popover>
    </div>
  );
}
