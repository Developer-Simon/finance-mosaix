import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { formatDate } from '../deposits/format';
import { getLocale, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { Popover, useDismiss } from './Popover';

const pad = (n: number) => String(n).padStart(2, '0');
const toIso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const fromIso = (iso: string) => new Date(`${iso}T00:00:00Z`);
const todayIso = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** Getippter Text als „YYYY-MM-DD“: ISO, deutsch „T.M.JJJJ“ oder englisch „M/T/JJJJ“; sonst ''. */
function parseDate(text: string): string {
  const s = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  const en = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const [y, m, d] = iso ? [iso[1]!, iso[2]!, iso[3]!] : de ? [de[3]!, de[2]!, de[1]!] : en ? [en[3]!, en[1]!, en[2]!] : ['', '', ''];
  if (y === '') return '';
  const result = `${y}-${pad(Number(m))}-${pad(Number(d))}`;
  const date = fromIso(result);
  // Tage wie der 31.02. rutschen weiter und fallen hier durch.
  return !Number.isNaN(date.getTime()) && toIso(date) === result ? result : '';
}

/** Gleicher Tag im Nachbarmonat, höchstens dessen letzter Tag. */
function addMonths(iso: string, count: number): string {
  const d = fromIso(iso);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + count, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d.getUTCDate(), last));
  return toIso(first);
}

function addDays(iso: string, count: number): string {
  const d = fromIso(iso);
  d.setUTCDate(d.getUTCDate() + count);
  return toIso(d);
}

const intl = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', { timeZone: 'UTC', ...options });

/** Monatsraster mit Pfeiltasten; Bild-auf/-ab blättert Monate, mit Umschalt Jahre. */
function Calendar({ value, onPick }: { value: string; onPick(iso: string): void }) {
  const [focused, setFocused] = useState(value || todayIso());
  // Richtung des letzten Blätterns mit der Maus; 0: per Tastatur, ohne Bewegung.
  const [slide, setSlide] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const focusPending = useRef(true);
  const month = focused.slice(0, 7);
  const today = todayIso();
  // Deutsch beginnt die Woche am Montag, Englisch am Sonntag.
  const weekStart = getLocale() === 'de' ? 1 : 0;
  const lead = (fromIso(`${month}-01`).getUTCDay() - weekStart + 7) % 7;
  const days = fromIso(addMonths(`${month}-01`, 1)).getTime() - fromIso(`${month}-01`).getTime();

  useEffect(() => {
    if (!focusPending.current) return;
    const target = grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]');
    if (!target) return;
    // Erst abhaken, wenn es geklappt hat: beim Öffnen ist die Fläche noch kurz unsichtbar.
    target.focus();
    if (document.activeElement === target) focusPending.current = false;
  });

  const onKey = (e: KeyboardEvent) => {
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const step = steps[e.key];
    const page = e.key === 'PageUp' ? -1 : e.key === 'PageDown' ? 1 : 0;
    if (step === undefined && page === 0) return;
    e.preventDefault();
    focusPending.current = true;
    setSlide(0);
    setFocused(step !== undefined ? addDays(focused, step) : addMonths(focused, page * (e.shiftKey ? 12 : 1)));
  };

  const turn = (count: number, byKey: boolean) => {
    setSlide(byKey ? 0 : Math.sign(count));
    setFocused(addMonths(focused, count));
  };

  const arrow = (count: number, label: string, mark: string) => (
    <button type="button" className="date-nav" aria-label={label} onClick={(e) => turn(count, e.detail === 0)}>{mark}</button>
  );

  return (
    <>
      <div className="date-head">
        {arrow(-12, t('month.prevYear'), '«')}
        {arrow(-1, t('month.prev'), '‹')}
        <span aria-live="polite">{intl({ month: 'long', year: 'numeric' }).format(fromIso(focused))}</span>
        {arrow(1, t('month.next'), '›')}
        {arrow(12, t('month.nextYear'), '»')}
      </div>
      <div className="date-week" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          // 2024-01-07 ist ein Sonntag.
          <span key={i}>{intl({ weekday: 'short' }).format(fromIso(addDays('2024-01-07', weekStart + i))).slice(0, 2)}</span>
        ))}
      </div>
      <div
        key={month}
        ref={grid}
        className={`date-days${slide === 0 ? '' : ' slide'}`}
        style={{ '--from': `${slide * 14}px` } as React.CSSProperties}
        onKeyDown={onKey}
      >
        {Array.from({ length: days / 86_400_000 }, (_, i) => {
          const iso = `${month}-${pad(i + 1)}`;
          return (
            <button
              key={iso}
              type="button"
              tabIndex={iso === focused ? 0 : -1}
              style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
              aria-current={iso === value ? 'date' : undefined}
              className={iso === today ? 'today' : undefined}
              aria-label={intl({ day: 'numeric', month: 'long', year: 'numeric' }).format(fromIso(iso))}
              onClick={() => onPick(iso)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <button type="button" className="date-today" onClick={() => onPick(today)}>{t('date.today')}</button>
    </>
  );
}

/** Datumsfeld zum Tippen, mit Kalender zum Anklicken. `value` ist „YYYY-MM-DD“ oder ''. */
export function DateField({ label, value, onChange, className = '' }: {
  label: string;
  value: string;
  onChange(value: string): void;
  className?: string;
}) {
  useLocale();
  const id = useId();
  const [text, setText] = useState(() => (value ? formatDate(value) : ''));
  const [left, setLeft] = useState(false);
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  // Jeder Öffnen-Vorgang startet den Kalender neu beim gewählten Tag.
  const [session, setSession] = useState(0);
  const [place, setPlace] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  // Von außen geänderte Werte zeigen, auch geleerte; halb Getipptes (parseDate ergibt '') bleibt stehen.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (parseDate(text) !== value) setText(value ? formatDate(value) : '');
  }

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  useDismiss(open, root, close);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const tr = trigger.current;
    const el = pop.current;
    if (!tr || !el) return;
    const r = tr.getBoundingClientRect();
    const edge = 8;
    // offsetWidth/-Height ignorieren die Skalierung beim Aufgehen.
    const x = Math.max(edge, Math.min(r.right - el.offsetWidth, window.innerWidth - el.offsetWidth - edge));
    const below = r.bottom + 6;
    const up = below + el.offsetHeight > window.innerHeight - edge && r.top - 6 - el.offsetHeight >= edge;
    setPlace({ left: x, top: up ? r.top - 6 - el.offsetHeight : below, up });
  }, [open]);

  const show = (byKey: boolean) => {
    setInstant(byKey);
    setPlace(null);
    setSession((s) => s + 1);
    setOpen(true);
  };

  return (
    <div className={`date-field ${className}`} ref={root}>
      <label htmlFor={id}>{label}</label>
      <div className="date-box">
        <input
          id={id}
          value={text}
          placeholder={t('date.placeholder')}
          autoComplete="off"
          aria-invalid={left && text.trim() !== '' && parseDate(text) === ''}
          onChange={(e) => {
            setText(e.target.value);
            setLeft(false);
            onChange(parseDate(e.target.value));
          }}
          onBlur={() => {
            setLeft(true);
            const iso = parseDate(text);
            if (iso) setText(formatDate(iso));
          }}
        />
        <button
          ref={trigger}
          type="button"
          className="date-open"
          aria-label={t('date.open')}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={(e) => (open ? close(false) : show(e.detail === 0))}
        >
          <Icon name="calendar" />
        </button>
      </div>
      <Popover
        ref={pop}
        open={open}
        instant={instant}
        className="date-popover"
        origin={place?.up ? 'bottom right' : 'top right'}
        style={{ position: 'fixed', left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}
      >
        <div role="dialog" aria-label={`${t('date.open')}: ${label}`}>
          <Calendar
            key={session}
            value={value}
            onPick={(iso) => {
              setText(formatDate(iso));
              onChange(iso);
              close(true);
            }}
          />
        </div>
      </Popover>
    </div>
  );
}
