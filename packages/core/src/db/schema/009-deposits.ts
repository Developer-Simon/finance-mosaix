// Festgeld: Vertrag, echte Monatsstände, verknüpfte Buchungen und Excel-Namen. Berechnete Stände werden nie gespeichert.
// Vertragsdaten fehlen gemeinsam, wenn ein Festgeld nur aus Excel bekannt ist.
export const DEPOSITS_SQL = `
CREATE TABLE deposits (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  principal_cents INTEGER,
  rate_milli INTEGER,
  start_date TEXT,
  term_months INTEGER,
  interest_mode TEXT CHECK (interest_mode IN ('end', 'compound', 'payout')),
  closed_on TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  CHECK ((principal_cents IS NULL) = (rate_milli IS NULL) AND (principal_cents IS NULL) = (start_date IS NULL)
     AND (principal_cents IS NULL) = (term_months IS NULL) AND (principal_cents IS NULL) = (interest_mode IS NULL))
);
CREATE TABLE deposit_stands (
  deposit_id INTEGER NOT NULL REFERENCES deposits(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount_cents INTEGER,
  expression TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'excel')),
  excel_cents INTEGER,
  excel_expression TEXT,
  PRIMARY KEY (deposit_id, month)
);
CREATE TABLE deposit_links (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  deposit_id INTEGER NOT NULL REFERENCES deposits(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('open', 'interest', 'repayment'))
);
CREATE INDEX deposit_links_deposit ON deposit_links(deposit_id);
CREATE TABLE deposit_aliases (
  source_name TEXT PRIMARY KEY COLLATE NOCASE,
  deposit_id INTEGER NOT NULL REFERENCES deposits(id) ON DELETE CASCADE
);
ALTER TABLE bank_accounts ADD COLUMN rate_milli INTEGER;
`;
