import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../i18n';

export interface Choice { id: number | null; label: string; hint?: string }

/** Eine Aktion unter der Liste, unabhängig vom Filter. */
export interface ChoiceAction { label: string; onPick(): void }

const MAX_MATCHES = 200;

/** Jedes Leerzeichen-getrennte Wort der Eingabe muss (ohne Groß-/Kleinschreibung) im Label vorkommen. */
export function filterChoices(choices: readonly Choice[], query: string): Choice[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter((word) => word !== '');
  return choices
    .filter((choice) => {
      const label = choice.label.toLowerCase();
      return words.every((word) => label.includes(word));
    })
    .slice(0, MAX_MATCHES);
}

export function ChoiceEditor({ choices, initial, preselect = false, onPick, onCancel, placeholder, action }: {
  choices: Choice[];
  initial: string;
  /** Letzter Eintrag nach einer Trennlinie; bleibt bei jedem Filter sichtbar. */
  action?: ChoiceAction;
  /**
   * Entspricht `initial` genau einem Eintrag, bleibt das Suchfeld leer und dieser Eintrag ist nur markiert,
   * damit alle anderen Einträge sichtbar bleiben. Anderer Text (z. B. ein getipptes Zeichen) filtert wie gehabt.
   */
  preselect?: boolean;
  onPick(choice: Choice): void;
  onCancel(): void;
  placeholder?: string;
}) {
  const selected = preselect && choices.some((choice) => choice.label === initial) ? initial : null;
  const [query, setQuery] = useState(selected === null ? initial : '');
  const [active, setActive] = useState(() => {
    if (selected === null) return 0;
    return Math.max(0, filterChoices(choices, '').findIndex((choice) => choice.label === selected));
  });
  const matches = useMemo(() => filterChoices(choices, query), [choices, query]);
  // Die Aktion steht hinter den Treffern und ist über den Index `matches.length` erreichbar.
  const count = matches.length + (action ? 1 : 0);
  const activeRef = useRef<HTMLLIElement>(null);
  // Nur Tastatur und Anfangsmarkierung scrollen die Liste; Mausbewegung und Mausrad nicht.
  const scrollToActive = useRef(true);

  // Die Markierung bleibt beim Durchlaufen mit den Pfeiltasten im sichtbaren Bereich.
  useEffect(() => {
    if (!scrollToActive.current) return;
    scrollToActive.current = false;
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active, matches]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        scrollToActive.current = true;
        setActive((index) => Math.min(index + 1, Math.max(count - 1, 0)));
        break;
      case 'ArrowUp':
        event.preventDefault();
        scrollToActive.current = true;
        setActive((index) => Math.max(index - 1, 0));
        break;
      case 'Enter':
      case 'Tab': {
        if (action && active === matches.length) {
          event.preventDefault();
          action.onPick();
          break;
        }
        const choice = matches[active];
        if (choice === undefined) break;
        event.preventDefault();
        onPick(choice);
        break;
      }
      case 'Escape':
        event.preventDefault();
        onCancel();
        break;
    }
  }

  return (
    <div className="choice-editor">
      <input
        className="choice-input"
        type="text"
        autoFocus
        value={query}
        placeholder={placeholder}
        onChange={(event) => {
          scrollToActive.current = true;
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {matches.length === 0 && <div className="choice-empty">{t('ledger.choice.none')}</div>}
      {count > 0 && (
        <ul className="choice-list" role="listbox">
          {matches.map((choice, index) => (
            <li
              key={`${choice.id ?? 'none'}-${choice.label}`}
              ref={index === active ? activeRef : undefined}
              role="option"
              aria-selected={index === active}
              className={index === active ? 'choice-item active' : 'choice-item'}
              onMouseEnter={() => setActive(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(choice);
              }}
            >
              <span className="choice-label">{choice.label}</span>
              {choice.hint !== undefined && <span className="choice-hint">{choice.hint}</span>}
            </li>
          ))}
          {action && (
            <>
              <li role="presentation" className="choice-separator" />
              <li
                ref={active === matches.length ? activeRef : undefined}
                role="option"
                aria-selected={active === matches.length}
                className={active === matches.length ? 'choice-item choice-action active' : 'choice-item choice-action'}
                onMouseEnter={() => setActive(matches.length)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  action.onPick();
                }}
              >
                <span className="choice-label">{action.label}</span>
              </li>
            </>
          )}
        </ul>
      )}
    </div>
  );
}
