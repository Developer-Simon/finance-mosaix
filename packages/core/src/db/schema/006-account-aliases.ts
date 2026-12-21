// Alte Namen von Buchungskonten. Ein umbenannter oder zusammengeführter Kontoname bleibt als Alias erhalten,
// damit alte Excel-Dateien dem Konto weiterhin zugeordnet werden.
export const ACCOUNT_ALIASES_SQL = `
CREATE TABLE account_aliases (
  source_name TEXT PRIMARY KEY COLLATE NOCASE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
);
`;
