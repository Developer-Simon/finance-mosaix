// Was der Excel-Import je Wertpapier und Monat merkt.
// quantity: bewusst gelassene Stückzahl. sold: der Verkauf dieser Stückzahl wurde gelassen. seen: Stückzahl im gelesenen Blatt.
// bridge: Der Bestand ab diesem Monat steht fest. trade_id ist der geschätzte Vorgang, der ihn ausgleicht, falls es einen gibt.
// loose: geschätzter Vorgang hinter einer Lücke zwischen den Blättern, sein Monat ist noch offen.
// Wird der Vorgang von Hand gespeichert (REPLACE) oder gelöscht, löst sich der Verweis und der Import fasst ihn nicht mehr an.
export const EXCEL_MARKS_SQL = `
CREATE TABLE security_excel_marks (
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  kind TEXT NOT NULL CHECK (kind IN ('quantity', 'sold', 'seen', 'bridge', 'loose')),
  quantity INTEGER NOT NULL,
  trade_id INTEGER REFERENCES trades(id) ON DELETE SET NULL CHECK (trade_id IS NULL OR kind IN ('bridge', 'loose')),
  PRIMARY KEY (security_id, month, kind)
);
CREATE INDEX security_excel_marks_trade ON security_excel_marks(trade_id);
`;
