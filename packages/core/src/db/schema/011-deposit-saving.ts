// Sparplan: regelmäßige Einzahlung eines Festgelds. Beide Spalten sind leer oder gefüllt.
// Laufzeit 0 in term_months heißt „ohne Ende“.
export const DEPOSIT_SAVING_SQL = `
ALTER TABLE deposits ADD COLUMN saving_cents INTEGER;
ALTER TABLE deposits ADD COLUMN saving_every INTEGER;
`;
