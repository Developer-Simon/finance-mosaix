import type { Db } from '../db/database';
import { exportFileName } from './labels';
import { buildYearModel } from './model';
import type { ExportOptions } from './types';
import { writeYearWorkbook } from './write';

export * from './types';
export * from './labels';
export * from './columns';
export * from './rows';
export * from './opening';
export * from './model';
export * from './write';
export * from './preview';

/** Arbeitsmappe eines Jahres als .xlsx; liest nur aus der Datenbank. */
export async function exportYear(db: Db, opts: ExportOptions): Promise<{ fileName: string; data: Uint8Array }> {
  const model = buildYearModel(db, opts);
  return { fileName: exportFileName(opts), data: await writeYearWorkbook(model) };
}
