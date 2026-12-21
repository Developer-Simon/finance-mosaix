export type ImportKind = 'excel' | 'statements';

const EXCEL_TYPES = new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);

/** Verfahren nach Dateiendung (Typ nur als Rückfall); null, wenn weder Excel noch PDF. */
export function kindOfFile(file: { name: string; type?: string }): ImportKind | null {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) return 'excel';
  if (name.endsWith('.pdf')) return 'statements';
  if (file.type === 'application/pdf') return 'statements';
  if (file.type && EXCEL_TYPES.has(file.type)) return 'excel';
  return null;
}

export type Routing =
  | { ok: true; kind: ImportKind; files: File[] }
  | { ok: false; reason: 'unsupported' | 'mixed' | 'multiExcel' };

/** Wählt das Verfahren für eine Dateiliste: Excel einzeln, PDFs gebündelt, nichts gemischt. */
export function routeFiles(files: File[]): Routing {
  const kinds = files.map(kindOfFile);
  if (files.length === 0 || kinds.some((k) => k === null)) return { ok: false, reason: 'unsupported' };
  const first = kinds[0] as ImportKind;
  if (kinds.some((k) => k !== first)) return { ok: false, reason: 'mixed' };
  if (first === 'excel' && files.length > 1) return { ok: false, reason: 'multiExcel' };
  return { ok: true, kind: first, files };
}
