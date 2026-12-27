import Database from 'better-sqlite3-multiple-ciphers';

// Nur für Tests: SQLite wartet nicht bei jedem Commit auf die Platte. Auf Windows-Runnern kostet das sonst die meiste Zeit.
// Die App selbst behält den sicheren Standard.
const pragma = Database.prototype.pragma;
Database.prototype.pragma = function (this: Database.Database, source, options) {
  const result = pragma.call(this, source, options);
  if (/^journal_mode\s*=/.test(source)) pragma.call(this, 'synchronous = OFF');
  return result;
};
