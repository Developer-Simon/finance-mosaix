// Bankkonten, Kontostände und Bank-Abgleich. Ersetzt opening_balances durch
// opening_totals (Summe je Monat) und opening_split (Aufteilung nur im frühesten Monat).
export const BALANCES_SQL = `
CREATE TABLE bank_accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  iban TEXT UNIQUE,
  institution TEXT,
  kind TEXT NOT NULL DEFAULT 'giro' CHECK (kind IN ('giro', 'savings', 'broker_cash')),
  account_id INTEGER REFERENCES accounts(id) ON DELETE RESTRICT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);
CREATE TABLE bank_account_aliases (
  source_name TEXT PRIMARY KEY COLLATE NOCASE,
  bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE
);
CREATE TABLE balance_checks (
  bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE RESTRICT,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount_cents INTEGER,
  expression TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'excel')),
  excel_cents INTEGER,
  excel_expression TEXT,
  PRIMARY KEY (bank_account_id, month)
);
CREATE TABLE opening_totals (
  month TEXT PRIMARY KEY CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount_cents INTEGER NOT NULL,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT
);
CREATE TABLE opening_split (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE RESTRICT,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount_cents INTEGER NOT NULL
);
INSERT INTO opening_totals (month, amount_cents, account_id)
  SELECT month, SUM(amount_cents), MIN(account_id) FROM opening_balances GROUP BY month;
INSERT INTO opening_split (account_id, month, amount_cents)
  SELECT account_id, month, amount_cents FROM opening_balances
   WHERE month = (SELECT MIN(month) FROM opening_balances)
     AND (SELECT COUNT(*) FROM opening_balances WHERE month = (SELECT MIN(month) FROM opening_balances)) > 1;
DROP TABLE opening_balances;
ALTER TABLE transactions ADD COLUMN is_correction INTEGER NOT NULL DEFAULT 0 CHECK (is_correction IN (0, 1));
`;
