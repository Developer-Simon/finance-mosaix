import { useState } from 'react';
import type { StatementPlan } from '@mosaix/core/statements';

/** Was an einer Zeile eben eingetroffen ist; delay in ms. */
export interface Arrival { delay: number; category: boolean; text: boolean }

interface Proposed { category: number | null; text: string | null }

/** Schlüssel → Werte aller Zeilen mit einem Feld vom Assistenten. */
function assistantValues(plan: StatementPlan): Map<string, Proposed> {
  const result = new Map<string, Proposed>();
  for (const { key, suggestion } of plan.statements.flatMap((s) => s.rows)) {
    const category = suggestion.categorySource?.kind === 'assistant' ? suggestion.categoryId : null;
    const text = suggestion.textSource?.kind === 'assistant' ? suggestion.text : null;
    if (category !== null || text !== null) result.set(key, { category, text });
  }
  return result;
}

/**
 * Neu eingetroffene oder geänderte Vorschläge, gestaffelt in Planreihenfolge. Das Ergebnis bleibt bis zum
 * nächsten Eintreffen stehen, damit weiteres Rendern die laufende Bewegung nicht abbricht; `settle` beendet sie
 * bei einer eigenen Wahl. Beim ersten Rendern ist es leer.
 */
export function useArrivals(plan: StatementPlan) {
  const rows = assistantValues(plan);
  const [seen, setSeen] = useState(() => ({ rows, arrivals: new Map<string, Arrival>() }));
  const changes = [...rows].flatMap(([key, value]) => {
    const before = seen.rows.get(key);
    const category = value.category !== null && value.category !== before?.category;
    const text = value.text !== null && value.text !== before?.text;
    return category || text ? [{ key, category, text }] : [];
  });
  // Zurückgenommene Werte zählen auch: Kommen sie wieder, bewegen sie sich erneut.
  const removed = [...seen.rows].some(([key, before]) => {
    const value = rows.get(key);
    return (before.category !== null && (value?.category ?? null) === null)
      || (before.text !== null && (value?.text ?? null) === null);
  });
  if (changes.length > 0 || removed) {
    const arrivals = new Map(changes.map(({ key, category, text }, i) =>
      [key, { delay: Math.min(i, 7) * 40, category, text }] as const));
    setSeen({ rows, arrivals });
  }
  const settle = () => setSeen((s) => ({ ...s, arrivals: new Map() }));
  return { arrivals: seen.arrivals, settle };
}
