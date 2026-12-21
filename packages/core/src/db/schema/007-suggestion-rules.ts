// Vorschlagsregeln: feste Regeln (exact, contains) und abgeschaltete Gegenparteien (off).
// normalized ist der Vergleichsschlüssel; pro Art nur einmal.
export const SUGGESTION_RULES_SQL = `
CREATE TABLE suggestion_rules (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('exact', 'contains', 'off')),
  pattern TEXT NOT NULL,
  normalized TEXT NOT NULL,
  text TEXT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  UNIQUE (kind, normalized)
);
`;
