import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, type IconName } from '../shell/icons';
import { Popover, useDismiss } from './Popover';

export interface MenuChoice<T> {
  value: T;
  label: string;
  indent?: boolean;
  /** Symbol vor der Beschriftung, im Auslöser und in der Liste. */
  icon?: IconName;
  /** Zweite Zeile in der Liste. */
  detail?: string;
  /** Überschrift über der ersten Wahl mit diesem Wert; gleiche Gruppen stehen hintereinander. */
  group?: string;
  /** Text im Auslöser, falls die Beschriftung ohne ihre Gruppe nicht reicht. */
  shown?: string;
}

/** Auswahlmenü für längere Listen (Konto, Kategorie), vollständig per Tastatur bedienbar. */
export function SelectMenu<T extends string | number>({ label, value, choices, onChange, hideLabel = false, className = '' }: {
  label: string;
  /** Beschriftung nur für Hilfstechnik, etwa in Tabellenzellen mit Spaltenkopf. */
  hideLabel?: boolean;
  className?: string;
  value: T;
  choices: MenuChoice<T>[];
  onChange(value: T): void;
}) {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // Das Menü hängt am Fenster (position: fixed), damit scrollende oder beschneidende Elternflächen es nicht abschneiden.
  const [place, setPlace] = useState<{ left: number; top: number; minWidth: number; up: boolean } | null>(null);
  const id = useId();
  const selected = choices.findIndex((c) => c.value === value);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  useDismiss(open, root, close);

  useLayoutEffect(() => {
    const el = pop.current;
    const tr = trigger.current;
    if (!open || !el || !tr) return;
    const r = tr.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const { width, height } = box;
    // Ursprung des umschließenden Blocks: Eine Fläche mit backdrop-filter wird zum Bezugspunkt von position: fixed.
    // Die Koordinaten sind Fensterkoordinaten, deshalb wird dieser Ursprung abgezogen (ohne Block: 0).
    const originX = box.left - (parseFloat(el.style.left) || 0);
    const originY = box.top - (parseFloat(el.style.top) || 0);
    const edge = 8;
    const left = Math.max(edge, Math.min(r.left, window.innerWidth - width - edge));
    const below = r.bottom + 4;
    const up = below + height > window.innerHeight - edge && r.top - 4 - height >= edge;
    setPlace({ left: left - originX, top: (up ? r.top - 4 - height : below) - originY, minWidth: r.width, up });
  }, [open, choices.length]);

  // Scrollen oder Größenänderung schließt das Menü, weil es nicht mehr am Auslöser hängt.
  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.('.select-list')) close(false);
    };
    const onResize = () => close(false);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    const item = list.current?.querySelectorAll<HTMLElement>('[role="option"]')[active];
    item?.focus();
  }, [open, active]);

  const show = (byKey: boolean) => {
    setInstant(byKey);
    setActive(Math.max(0, selected));
    setOpen(true);
  };

  const pick = (choice: MenuChoice<T>) => {
    onChange(choice.value);
    close(true);
  };

  const onListKey = (e: KeyboardEvent) => {
    const last = choices.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(active + 1, last),
      ArrowUp: Math.max(active - 1, 0),
      Home: 0,
      End: last,
    };
    const next = moves[e.key];
    if (next !== undefined) {
      e.preventDefault();
      setActive(next);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const choice = choices[active];
      if (choice) pick(choice);
    } else if (e.key === 'Escape') {
      // Escape schließt nur die Liste, nicht eine umgebende Fläche.
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const current = choices[selected];
  const currentText = current?.shown ?? current?.label ?? '';

  return (
    <div className={`select-menu ${hideLabel ? 'bare' : ''} ${className}`} ref={root}>
      <span className="select-label" id={id}>{label}</span>
      <button
        ref={trigger}
        type="button"
        className="select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${currentText}`}
        onClick={(e) => (open ? close(false) : show(e.detail === 0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            show(true);
          }
        }}
      >
        {choices[selected]?.icon && <Icon name={choices[selected].icon} className="select-icon" />}
        <span className="select-value">{currentText}</span>
        <svg viewBox="0 0 10 14" aria-hidden="true"><path d="M2 5l3-3 3 3M2 9l3 3 3-3" /></svg>
      </button>
      <Popover
        ref={pop}
        open={open}
        instant={instant}
        className="select-list"
        origin={place?.up ? 'bottom left' : 'top left'}
        style={{ position: 'fixed', left: place?.left ?? 0, top: place?.top ?? 0, minWidth: place?.minWidth, visibility: place ? 'visible' : 'hidden' }}
      >
        <ul ref={list} role="listbox" aria-labelledby={id} onKeyDown={onListKey}>
          {choices.map((c, i) => (
            <Fragment key={c.value}>
            {c.group !== undefined && c.group !== choices[i - 1]?.group && (
              <li role="presentation" className="select-group">{c.group}</li>
            )}
            <li
              role="option"
              aria-selected={c.value === value}
              tabIndex={i === active ? 0 : -1}
              className={c.indent ? 'indent' : undefined}
              onClick={() => pick(c)}
              onPointerMove={() => setActive(i)}
            >
              <span className="tick" aria-hidden="true">{c.value === value && <Icon name="check" />}</span>
              {c.icon && <Icon name={c.icon} className="select-icon" />}
              <span className="select-text">
                {c.label}
                {c.detail && <small>{c.detail}</small>}
              </span>
            </li>
            </Fragment>
          ))}
        </ul>
      </Popover>
    </div>
  );
}
