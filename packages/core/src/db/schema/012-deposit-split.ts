// Ein Excel-Name und eine Buchung dürfen zu mehreren Festgeldern gehören. amount_cents NULL = ganze Buchung.
export const DEPOSIT_SPLIT_SQL = `
CREATE TABLE deposit_aliases_new (
  source_name TEXT NOT NULL COLLATE NOCASE,
  deposit_id INTEGER NOT NULL REFERENCES deposits(id) ON DELETE CASCADE,
  PRIMARY KEY (source_name, deposit_id)
);
INSERT INTO deposit_aliases_new (source_name, deposit_id) SELECT source_name, deposit_id FROM deposit_aliases;
DROP TABLE deposit_aliases;
ALTER TABLE deposit_aliases_new RENAME TO deposit_aliases;
CREATE TABLE deposit_links_new (
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  deposit_id INTEGER NOT NULL REFERENCES deposits(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('open', 'interest', 'repayment')),
  amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents <> 0),
  PRIMARY KEY (transaction_id, deposit_id)
);
INSERT INTO deposit_links_new (transaction_id, deposit_id, role) SELECT transaction_id, deposit_id, role FROM deposit_links;
DROP TABLE deposit_links;
ALTER TABLE deposit_links_new RENAME TO deposit_links;
CREATE INDEX deposit_links_deposit ON deposit_links(deposit_id);
CREATE TABLE deposit_sum_stands (
  source_name TEXT NOT NULL COLLATE NOCASE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  excel_cents INTEGER NOT NULL,
  excel_expression TEXT,
  PRIMARY KEY (source_name, month)
);
`;
