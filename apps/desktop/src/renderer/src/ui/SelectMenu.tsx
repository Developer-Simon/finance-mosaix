import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Popover, useDismiss } from './Popover';

export interface MenuChoice<T> {
  value: T;
  label: string;
  indent?: boolean;
}

/** Auswahlmenü für längere Listen (Konto, Kategorie), vollständig per Tastatur bedienbar. */
export function SelectMenu<T extends string | number>({ label, value, choices, onChange }: {
  label: string;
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
  const id = useId();
  const selected = choices.findIndex((c) => c.value === value);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  useDismiss(open, root, close);

  useEffect(() => {
    if (!open) return;
    const item = list.current?.children[active] as HTMLElement | undefined;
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
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  return (
    <div className="select-menu" ref={root}>
      <span className="select-label" id={id}>{label}</span>
      <button
        ref={trigger}
        type="button"
        className="select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${choices[selected]?.label ?? ''}`}
        onClick={(e) => (open ? close(false) : show(e.detail === 0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            show(true);
          }
        }}
      >
        <span>{choices[selected]?.label}</span>
        <svg viewBox="0 0 10 14" aria-hidden="true"><path d="M2 5l3-3 3 3M2 9l3 3 3-3" /></svg>
      </button>
      <Popover open={open} instant={instant} className="select-list">
        <ul ref={list} role="listbox" aria-labelledby={id} onKeyDown={onListKey}>
          {choices.map((c, i) => (
            <li
              key={c.value}
              role="option"
              aria-selected={c.value === value}
              tabIndex={i === active ? 0 : -1}
              className={c.indent ? 'indent' : undefined}
              onClick={() => pick(c)}
              onPointerMove={() => setActive(i)}
            >
              <span className="tick" aria-hidden="true">{c.value === value ? '✓' : ''}</span>
              {c.label}
            </li>
          ))}
        </ul>
      </Popover>
    </div>
  );
}
