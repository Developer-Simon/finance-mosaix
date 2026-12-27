/** Einordnung der Veränderung gegenüber dem Vormonat; NULL = aus Vertrag und Buchungen berechnet. */
export const DEPOSIT_STAND_KIND_SQL = `
ALTER TABLE deposit_stands ADD COLUMN kind TEXT CHECK (kind IN ('interest', 'flow'));
`;
