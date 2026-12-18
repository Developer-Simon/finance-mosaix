export const INIT_SQL = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'saving', 'transfer')),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX categories_top_name ON categories(name COLLATE NOCASE) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX categories_child_name ON categories(parent_id, name COLLATE NOCASE) WHERE parent_id IS NOT NULL;

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  date_is_estimated INTEGER NOT NULL DEFAULT 0 CHECK (date_is_estimated IN (0, 1)),
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  text TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX transactions_date ON transactions(date);

CREATE TABLE transaction_lines (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  category_id INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL,
  expression TEXT,
  linked_line_id INTEGER REFERENCES transaction_lines(id) ON DELETE SET NULL
);
CREATE INDEX transaction_lines_tx ON transaction_lines(transaction_id);
CREATE INDEX transaction_lines_category ON transaction_lines(category_id);

CREATE TABLE opening_balances (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount_cents INTEGER NOT NULL,
  PRIMARY KEY (account_id, month)
);

CREATE TABLE import_sources (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  excel_nr INTEGER NOT NULL,
  last_imported TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE (month, excel_nr)
);

CREATE TABLE category_mappings (
  source_label TEXT PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE
);
`;
