import type { Db } from '../db/database';
import type { Transaction } from '../ledger/types';
import type { AccountTarget, CategoryTarget } from './mapping';
import type { ParsedRow, ParsedSheet } from './types';

export type CategoryKey = number | `new:${string}` | null;     // null = Spalte übersprungen (Zelle fällt weg)
export interface CanonLine { category: CategoryKey; cents: number; expression: string | null; link: string | null }  // link 'YYYY-MM#nr#<categoryKey>' oder 'tx:<id>'
export interface CanonRow { text: string; account: number | `new:${string}`; totalCents: number | null; lines: CanonLine[] }  // lines sortiert: Rest zuerst, dann nach Spaltenreihenfolge (Excel) bzw. position (App)
export interface MappingContext { columns: Map<string, CategoryTarget>; accounts: Map<string | null, AccountTarget> }  // key = label bzw. Kontoname; null = „ohne Konto“ (in CommitRequest.accounts als '' übertragen)

/** Feste Schlüsselreihenfolge, damit gleiche Zeilen gleich serialisiert werden. */
export function canonKey(row: CanonRow): string {
  return JSON.stringify({
    text: row.text,
    account: row.account,
    totalCents: row.totalCents,
    lines: row.lines.map((line) => ({
      category: line.category,
      cents: line.cents,
      expression: line.expression,
      link: line.link,
    })),
  });
}

function categoryKeyOf(target: CategoryTarget | undefined, label: string): CategoryKey {
  if (target === undefined) throw new Error(`Keine Kategorie-Zuordnung für Spalte ${label}.`);
  if ('skip' in target) return null;
  if ('categoryId' in target) return target.categoryId;
  return `new:${target.create.main}/${target.create.sub}`;
}

function accountKeyOf(ctx: MappingContext, name: string | null): number | `new:${string}` {
  const target = ctx.accounts.get(name);
  if (target === undefined) throw new Error(`Keine Konto-Zuordnung für ${name ?? 'ohne Konto'}.`);
  if ('accountId' in target) return target.accountId;
  return `new:${target.create.name}`;
}

export function canonFromSheetRow(row: ParsedRow, sheet: ParsedSheet, ctx: MappingContext): CanonRow {
  const columnOf = (col: number) => sheet.columns.find((c) => c.col === col);
  const keyOfCol = (col: number): CategoryKey => {
    const column = columnOf(col);
    if (!column) throw new Error(`Spalte ${col} fehlt im Blatt ${sheet.name}.`);
    return categoryKeyOf(ctx.columns.get(column.label), column.label);
  };

  const lines = row.cells.flatMap((cell) => {
    const category = keyOfCol(cell.col);
    if (category === null) return [];
    let link: string | null = null;
    if (cell.linkTo) {
      const target = sheet.rows.find((r) => r.sheetRow === cell.linkTo!.sheetRow);
      const targetCategory = keyOfCol(cell.linkTo.col);
      if (target && targetCategory !== null) link = `${sheet.month}#${target.excelNr}#${targetCategory}`;
    }
    return [{ col: cell.col, line: { category, cents: cell.cents, expression: cell.expression, link } }];
  });
  // Rest zuerst, danach die übrigen Spalten in Excel-Reihenfolge (stabil sortiert).
  const ordered = [
    ...lines.filter((l) => l.col === row.remainderCol),
    ...lines.filter((l) => l.col !== row.remainderCol),
  ].map((l) => l.line);

  return {
    text: row.text,
    account: accountKeyOf(ctx, row.account),
    totalCents: row.totalCents,
    lines: ordered,
  };
}

export function canonFromTransaction(db: Db, tx: Transaction): CanonRow {
  const linkOf = (linkedLineId: number | null): string | null => {
    if (linkedLineId === null) return null;
    const target = db.prepare(
      `SELECT l.transaction_id, l.category_id, s.month, s.excel_nr
         FROM transaction_lines l LEFT JOIN import_sources s ON s.transaction_id = l.transaction_id
        WHERE l.id = ?`,
    ).get(linkedLineId) as { transaction_id: number; category_id: number | null; month: string | null; excel_nr: number | null };
    return target.month !== null ? `${target.month}#${target.excel_nr}#${target.category_id}` : `tx:${target.transaction_id}`;
  };

  return {
    text: tx.text,
    account: tx.accountId,
    totalCents: tx.totalCents,
    lines: tx.lines.map((line) => ({
      category: line.categoryId,
      cents: line.amountCents,
      expression: line.expression,
      link: linkOf(line.linkedLineId),
    })),
  };
}
