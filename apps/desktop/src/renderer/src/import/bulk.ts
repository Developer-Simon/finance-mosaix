import type { DiffAction, SheetDiff } from '../api/imports';

export interface BulkDecisions {
  decisions: Record<string, DiffAction>;
  applied: number;
  skipped: number;
}

/**
 * Setzt `action` für alle sichtbaren Zeilen eines Blatts (Buchungen, Kontostände und Festgelder, Status ≠ unchanged),
 * sofern die Zeile sie erlaubt. Nicht erlaubte Zeilen zählen als übersprungen.
 */
export function bulkDecisions(sheet: SheetDiff, action: DiffAction): BulkDecisions {
  const decisions: Record<string, DiffAction> = {};
  let applied = 0;
  let skipped = 0;
  for (const row of [...sheet.rows, ...sheet.balances, ...sheet.deposits]) {
    if (row.status === 'unchanged') continue;
    if (row.allowed.includes(action)) {
      decisions[row.key] = action;
      applied += 1;
    } else {
      skipped += 1;
    }
  }
  return { decisions, applied, skipped };
}
