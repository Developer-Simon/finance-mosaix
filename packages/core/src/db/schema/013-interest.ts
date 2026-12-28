// Zinsen von Hand zugeordnet (bank_account_id NULL = ausdrücklich kein Zins) und datierte Zinsänderungen.
// bank_accounts.rate_milli gilt vor der ersten Änderung.
export const INTEREST_SQL = `
CREATE TABLE interest_marks (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  bank_account_id INTEGER REFERENCES bank_accounts(id) ON DELETE CASCADE
);
CREATE TABLE bank_rate_changes (
  bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
  from_date TEXT NOT NULL,
  rate_milli INTEGER NOT NULL,
  PRIMARY KEY (bank_account_id, from_date)
);
`;
