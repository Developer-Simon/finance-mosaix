import type { ReactNode } from 'react';

export interface Choice<T> {
  value: T;
  label: ReactNode;
}

/** Segment-Steuerung für wenige, gleichrangige Optionen; die Markierung gleitet zur Auswahl. */
export function Segmented<T extends string>({ label, value, choices, onChange }: {
  label: string;
  value: T;
  choices: Choice<T>[];
  onChange(value: T): void;
}) {
  const index = Math.max(0, choices.findIndex((c) => c.value === value));
  return (
    <div className="segmented" role="group" aria-label={label}>
      <span
        className="thumb"
        aria-hidden="true"
        style={{ width: `calc((100% - 4px) / ${choices.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {choices.map((c) => (
        <button key={c.value} type="button" aria-pressed={c.value === value} onClick={() => onChange(c.value)}>
          {c.label}
        </button>
      ))}
    </div>
  );
}
