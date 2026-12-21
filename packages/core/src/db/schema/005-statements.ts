// Kontoauszüge: Buchungen je Auszug (statement_sources) und Auszugsrahmen (statements).
// balance_checks bekommt den Quellwert „statement“ und die Spalten für den Auszugsstand.
export const STATEMENTS_SQL = `
CREATE TABLE statements (
  id INTEGER PRIMARY KEY,
  bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  opening_cents INTEGER NOT NULL,
  closing_cents INTEGER NOT NULL,
  file_id INTEGER REFERENCES import_files(id) ON DELETE SET NULL,
  imported_at TEXT NOT NULL,
  UNIQUE (bank_account_id, period_from, period_to)
);
CREATE TABLE statement_sources (
  id INTEGER PRIMARY KEY,
  statement_id INTEGER NOT NULL REFERENCES statements(id) ON DELETE CASCADE,
  bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL,
  booking_date TEXT NOT NULL,
  value_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  counterparty TEXT,
  counterparty_iban TEXT,
  operation TEXT NOT NULL,
  purpose TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  occurrence INTEGER NOT NULL,
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1)),
  transfer_source_id INTEGER REFERENCES statement_sources(id) ON DELETE SET NULL,
  UNIQUE (bank_account_id, fingerprint, occurrence)
);
CREATE UNIQUE INDEX statement_sources_tx ON statement_sources(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE TABLE balance_checks_new (
  bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount_cents INTEGER,
  expression TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'excel', 'statement')),
  excel_cents INTEGER,
  excel_expression TEXT,
  statement_cents INTEGER,
  statement_decided_cents INTEGER,
  PRIMARY KEY (bank_account_id, month)
);
INSERT INTO balance_checks_new (bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression)
  SELECT bank_account_id, month, amount_cents, expression, source, excel_cents, excel_expression FROM balance_checks;
DROP TABLE balance_checks;
ALTER TABLE balance_checks_new RENAME TO balance_checks;
`;
