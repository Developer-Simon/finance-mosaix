import { projectRows, withheldCount } from './project';
import type { AttachedRow, DataScope, SentTransaction } from './types';

/** Was vom Anhang nach der Freigabe den Assistenten erreicht: Anzahl, zurückgehaltene Zeilen und die erste Zeile. */
export interface ScopeSample { count: number; withheld: number; sample: SentTransaction | null }

/** Beispiel für die Freigabe: die erste Zeile, so wie sie der Assistent sähe. */
export function scopeSample(rows: readonly AttachedRow[], scope: DataScope): ScopeSample {
  return {
    count: rows.length,
    withheld: withheldCount(rows, scope),
    sample: projectRows(rows, scope)[0] ?? null,
  };
}
