import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChoiceEditor, type Choice } from '../ledger/ChoiceEditor';
import { Popover, useDismiss } from '../ui/Popover';

/**
 * Kategorie-Auswahl, die am Fenster hängt (position: fixed) statt in der Zeile. So erzeugt sie weder eine
 * Scrollleiste noch verschiebt sie die Tabelle; sie wächst aus dem Auslöser und geht denselben Weg zurück.
 */
export function CategoryPicker({ label, choices, children, noneLabel, onPick, onNone }: {
  label: string;
  choices: Choice[];
  /** Inhalt des Auslösers. */
  children: ReactNode;
  noneLabel: string;
  onPick(id: number): void;
  onNone(): void;
}) {
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [place, setPlace] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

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
    const { width, height } = el.getBoundingClientRect();
    const edge = 8;
    const left = Math.max(edge, Math.min(r.left, window.innerWidth - width - edge));
    const below = r.bottom + 4;
    const up = below + height > window.innerHeight - edge && r.top - 4 - height >= edge;
    setPlace({ left, top: up ? r.top - 4 - height : below, up });
  }, [open]);

  // Scrollen außerhalb der Liste löst das Menü vom Auslöser, deshalb schließt es.
  useLayoutEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.('.category-pop')) close(false);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', () => close(false), { once: true });
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [open, close]);

  return (
    <div className="category-picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="category-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(event) => {
          setInstant(event.detail === 0);
          setPlace(null);
          setOpen((o) => !o);
        }}
      >
        {children}
      </button>
      <Popover
        ref={pop}
        open={open}
        instant={instant}
        className="category-pop"
        origin={place?.up ? 'bottom left' : 'top left'}
        style={{ position: 'fixed', left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}
      >
        <ChoiceEditor
          choices={choices}
          initial=""
          action={{ label: noneLabel, onPick: () => { close(true); onNone(); } }}
          onPick={(choice) => {
            close(true);
            if (choice.id !== null) onPick(choice.id);
          }}
          onCancel={() => close(true)}
        />
      </Popover>
    </div>
  );
}
