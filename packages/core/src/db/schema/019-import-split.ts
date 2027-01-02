// Merkt, dass eine Excel-Zeile beim Import in mehrere Buchungen geteilt wurde.
export const IMPORT_SPLIT_SQL = `
ALTER TABLE import_sources ADD COLUMN split INTEGER NOT NULL DEFAULT 0 CHECK (split IN (0, 1));
`;
