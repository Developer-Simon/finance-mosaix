// Mehrere Umsätze je Buchung: der Umsatzindex wird nicht mehr eindeutig.
// line_id zeigt auf die Teilzeile, zu der ein Umsatz gehört.
export const COMBINED_SOURCES_SQL = `
DROP INDEX statement_sources_tx;
CREATE INDEX statement_sources_tx ON statement_sources(transaction_id);
ALTER TABLE statement_sources ADD COLUMN line_id INTEGER REFERENCES transaction_lines(id) ON DELETE SET NULL;
`;
