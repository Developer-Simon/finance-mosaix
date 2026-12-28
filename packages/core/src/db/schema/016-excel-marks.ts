// Excel-Stückzahlen, die beim Import bewusst gelassen wurden. kind 'sold': der Verkauf dieser Stückzahl wurde gelassen.
export const EXCEL_MARKS_SQL = `
CREATE TABLE security_excel_marks (
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  kind TEXT NOT NULL CHECK (kind IN ('quantity', 'sold')),
  quantity INTEGER NOT NULL,
  PRIMARY KEY (security_id, month, kind)
);
`;
