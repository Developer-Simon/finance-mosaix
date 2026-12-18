import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../i18n';

export interface Choice { id: number | null; label: string; hint?: string }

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

export function ChoiceEditor({ choices, initial, onPick, onCancel, placeholder }: {
  choices: Choice[];
  initial: string;
  onPick(choice: Choice): void;
  onCancel(): void;
  placeholder?: string;
}) {
  const [query, setQuery] = useState(initial);
  const [active, setActive] = useState(0);
  const matches = useMemo(() => filterChoices(choices, query), [choices, query]);
  const activeRef = useRef<HTMLLIElement>(null);

  // Die Markierung bleibt beim Durchlaufen mit den Pfeiltasten im sichtbaren Bereich.
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active, matches]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActive((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive((index) => Math.max(index - 1, 0));
        break;
      case 'Enter':
      case 'Tab': {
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
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {matches.length === 0 ? (
        <div className="choice-empty">{t('ledger.choice.none')}</div>
      ) : (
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
        </ul>
      )}
    </div>
  );
}
