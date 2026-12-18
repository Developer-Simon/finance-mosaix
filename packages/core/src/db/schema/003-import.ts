export const IMPORT_SQL = `
CREATE TABLE import_files (
  id INTEGER PRIMARY KEY,
  file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  content BLOB NOT NULL
);
CREATE INDEX import_files_name ON import_files(file_name, imported_at);
CREATE TABLE import_tombstones (
  month TEXT NOT NULL,
  excel_nr INTEGER NOT NULL,
  last_imported TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (month, excel_nr)
);
`;
