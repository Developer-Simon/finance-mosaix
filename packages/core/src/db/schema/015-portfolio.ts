// Depot: Wertpapiere, Depots, Vorgänge, Monatskurse und Excel-Namen. Bestand, Invest und Gewinn werden nie gespeichert.
// quantity in Hundertmillionsteln Stück, price_micro in Millionstel Euro. amount_cents ist der gezahlte oder erhaltene Betrag.
export const PORTFOLIO_SQL = `
CREATE TABLE securities (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  isin TEXT UNIQUE,
  symbol TEXT,
  excel_code TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE depots (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  bank_account_id INTEGER REFERENCES bank_accounts(id) ON DELETE SET NULL
);
CREATE TABLE trades (
  id INTEGER PRIMARY KEY,
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  depot_id INTEGER REFERENCES depots(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('open', 'buy', 'sell', 'dividend', 'split')),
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
  CHECK (amount_cents IS NOT NULL OR kind IN ('open', 'split')),
  CHECK ((kind IN ('open', 'buy', 'sell')) = (quantity > 0)),
  CHECK ((kind = 'split') = (split_new IS NOT NULL) AND (split_new IS NULL) = (split_old IS NULL))
);
CREATE INDEX trades_security ON trades(security_id, date);
CREATE INDEX trades_transaction ON trades(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE TABLE security_prices (
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  price_micro INTEGER,
  expression TEXT,
  price_date TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'excel', 'online', 'statement')),
  provider TEXT,
  excel_micro INTEGER,
  excel_expression TEXT,
  PRIMARY KEY (security_id, month)
);
CREATE TABLE security_aliases (
  source_name TEXT NOT NULL COLLATE NOCASE,
  source_code TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  PRIMARY KEY (source_name, source_code)
);
`;
