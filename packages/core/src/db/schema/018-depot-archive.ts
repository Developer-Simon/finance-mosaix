// Archivierte Depots stehen in keiner Auswahl mehr; Verlauf und Werte zählen weiter.
export const DEPOT_ARCHIVE_SQL = `
ALTER TABLE depots ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
`;
