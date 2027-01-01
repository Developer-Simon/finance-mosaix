// Übertrag zwischen Depots und Herkunft aus Dokumenten.
// DROP TABLE löst ON DELETE SET NULL aus. Deshalb werden die Verweise der Excel-Merker vorher gesichert.
export const DOCUMENTS_SQL = `
CREATE TABLE excel_marks_links AS
  SELECT security_id, month, kind, trade_id FROM security_excel_marks WHERE trade_id IS NOT NULL;
CREATE TABLE trades_new (
  id INTEGER PRIMARY KEY,
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  depot_id INTEGER REFERENCES depots(id) ON DELETE RESTRICT,
  to_depot_id INTEGER REFERENCES depots(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('open', 'buy', 'sell', 'dividend', 'split', 'transfer')),
  date TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  amount_cents INTEGER,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  price_micro INTEGER,
  split_new INTEGER,
  split_old INTEGER,
  source TEXT NOT NULL CHECK (source IN ('manual', 'excel', 'statement', 'note')),
  estimated INTEGER NOT NULL DEFAULT 0 CHECK (estimated IN (0, 1)),
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  CHECK (amount_cents IS NOT NULL OR kind IN ('open', 'split', 'transfer')),
  CHECK ((kind IN ('open', 'buy', 'sell', 'transfer')) = (quantity > 0)),
  CHECK ((kind = 'split') = (split_new IS NOT NULL) AND (split_new IS NULL) = (split_old IS NULL)),
  CHECK (kind = 'transfer' OR to_depot_id IS NULL),
  CHECK (kind <> 'transfer' OR (depot_id IS NOT NULL AND depot_id IS NOT to_depot_id AND amount_cents IS NULL AND transaction_id IS NULL))
);
INSERT INTO trades_new (id, security_id, depot_id, kind, date, quantity, amount_cents, fee_cents, price_micro,
    split_new, split_old, source, estimated, transaction_id)
  SELECT id, security_id, depot_id, kind, date, quantity, amount_cents, fee_cents, price_micro,
    split_new, split_old, source, estimated, transaction_id FROM trades;
DROP TABLE trades;
ALTER TABLE trades_new RENAME TO trades;
CREATE INDEX trades_security ON trades(security_id, date);
CREATE INDEX trades_transaction ON trades(transaction_id) WHERE transaction_id IS NOT NULL;
UPDATE security_excel_marks SET trade_id = (
  SELECT l.trade_id FROM excel_marks_links l
   WHERE l.security_id = security_excel_marks.security_id AND l.month = security_excel_marks.month AND l.kind = security_excel_marks.kind);
DROP TABLE excel_marks_links;
-- Aus welchem Dokument ein Vorgang stammt. part unterscheidet Verkauf (0) und Kauf (1) eines Umtauschs.
CREATE TABLE trade_sources (
  broker TEXT NOT NULL CHECK (broker IN ('trade_republic', 'scalable')),
  fingerprint TEXT NOT NULL,
  part INTEGER NOT NULL DEFAULT 0,
  trade_id INTEGER NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  value_date TEXT,
  PRIMARY KEY (broker, fingerprint, part)
);
CREATE INDEX trade_sources_trade ON trade_sources(trade_id);
-- Dokumente ohne Vorgang. facts: Eckdaten, über die ein Storno seine Abrechnung findet.
CREATE TABLE skipped_documents (
  broker TEXT NOT NULL CHECK (broker IN ('trade_republic', 'scalable')),
  fingerprint TEXT NOT NULL,
  facts TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('skipped', 'storno')),
  PRIMARY KEY (broker, fingerprint)
);
CREATE TABLE depot_numbers (
  broker TEXT NOT NULL CHECK (broker IN ('trade_republic', 'scalable')),
  number TEXT NOT NULL,
  depot_id INTEGER NOT NULL REFERENCES depots(id) ON DELETE CASCADE,
  PRIMARY KEY (broker, number)
);
-- Bewusst gelassene Abweichung zwischen Depotauszug und App (Auszug minus App).
CREATE TABLE depot_quantity_marks (
  depot_id INTEGER NOT NULL REFERENCES depots(id) ON DELETE CASCADE,
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  difference INTEGER NOT NULL,
  PRIMARY KEY (depot_id, security_id)
);
`;
