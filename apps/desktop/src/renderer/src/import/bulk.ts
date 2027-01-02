import type { RowAction, DiffAction, SheetDiff } from '../api/imports';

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
    // Geteilte Zeilen nie über „Excel übernehmen“ setzen: sonst stünde der volle Betrag zusätzlich zu den Teilen im Buch.
    if (action === 'take_excel' && 'split' in row && row.split === true) {
      skipped += 1;
      continue;
    }
    if (row.allowed.includes(action)) {
      decisions[row.key] = action;
      applied += 1;
    } else {
      skipped += 1;
    }
  }
  return { decisions, applied, skipped };
}

/** Vorgaben der Vorschau, überschrieben mit früheren Wahlen, soweit sie zur Zeile noch passen. */
export function keptDecisions(diffs: SheetDiff[], previous: Record<string, RowAction>): Record<string, RowAction> {
  const out: Record<string, RowAction> = {};
  for (const diff of diffs) {
    for (const row of [...diff.rows, ...diff.balances, ...diff.deposits]) {
      const wanted = previous[row.key];
      const fits = wanted !== undefined && (wanted.startsWith('link:')
        ? 'links' in row && (row.links ?? []).some((l) => `link:${l.transactionId}` === wanted)
        : (row.allowed as string[]).includes(wanted));
      const action = fits ? wanted : row.defaultAction;
      if (action !== null) out[row.key] = action;
    }
  }
  return out;
}
