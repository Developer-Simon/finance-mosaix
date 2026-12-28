import type { Db } from '../db/database';
import { BankAccountsDifferError } from '../errors';
import { getBankAccount, saveBankAlias } from './bankAccounts';
import type { BankAccount } from './bankAccounts';

export interface MergePreview {
  differing: { month: string; sourceCents: number; targetCents: number }[];
}

/** Prüft das Konten-Paar: gleiche Konten und zwei verschiedene IBANs werden abgelehnt. */
function loadPair(db: Db, sourceId: number, targetId: number): { source: BankAccount; target: BankAccount } {
  if (sourceId === targetId) throw new BankAccountsDifferError('The same bank account cannot be merged with itself.');
  const source = getBankAccount(db, sourceId);
  const target = getBankAccount(db, targetId);
  if (source.iban !== null && target.iban !== null) throw new BankAccountsDifferError('The bank accounts have different IBANs.');
  return { source, target };
}

/** Monate, in denen beide Konten einen Stand haben und die Stände abweichen. Schreibt nichts. */
export function bankMergePreview(db: Db, sourceId: number, targetId: number): MergePreview {
  loadPair(db, sourceId, targetId);
  const rows = db.prepare(
    `SELECT s.month AS month, s.amount_cents AS sourceCents, t.amount_cents AS targetCents
       FROM balance_checks s
       JOIN balance_checks t ON t.month = s.month AND t.bank_account_id = ?
      WHERE s.bank_account_id = ? AND s.amount_cents IS NOT NULL AND t.amount_cents IS NOT NULL
        AND s.amount_cents <> t.amount_cents
      ORDER BY s.month`,
  ).all(targetId, sourceId) as { month: string; sourceCents: number; targetCents: number }[];
  return { differing: rows };
}

/**
 * Legt das Quellkonto in das Zielkonto. Ziel behält Name, Art und Zuordnung; IBAN, Institut und Zuordnung
 * übernimmt es nur, wo sie fehlen. Aliase, der Quellname, Auszüge und Stände wandern mit; bei Ständen gilt
 * das Ziel, die Quelle füllt nur Monate ohne Zielstand. Das Quellkonto wird gelöscht.
 */
export function mergeBankAccounts(db: Db, sourceId: number, targetId: number): BankAccount {
  const { source } = loadPair(db, sourceId, targetId);
  db.transaction((): void => {
    const sourceRows = db.prepare('SELECT month FROM balance_checks WHERE bank_account_id = ?').all(sourceId) as { month: string }[];
    for (const { month } of sourceRows) {
      const target = db.prepare('SELECT amount_cents FROM balance_checks WHERE bank_account_id = ? AND month = ?')
        .get(targetId, month) as { amount_cents: number | null } | undefined;
      if (target?.amount_cents != null) continue;
      // Ein Ziel-Eintrag ohne Betrag wird durch den Quell-Eintrag ersetzt, damit der Monat nur einmal existiert.
      if (target) db.prepare('DELETE FROM balance_checks WHERE bank_account_id = ? AND month = ?').run(targetId, month);
      db.prepare('UPDATE balance_checks SET bank_account_id = ? WHERE bank_account_id = ? AND month = ?').run(targetId, sourceId, month);
    }
    db.prepare('UPDATE statements SET bank_account_id = ? WHERE bank_account_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE statement_sources SET bank_account_id = ? WHERE bank_account_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE bank_account_aliases SET bank_account_id = ? WHERE bank_account_id = ?').run(targetId, sourceId);
    db.prepare('UPDATE depots SET bank_account_id = ? WHERE bank_account_id = ?').run(targetId, sourceId);
    // Die Stände, die das Ziel behält, bleiben beim Quellkonto zurück und fallen mit ihm weg.
    db.prepare('DELETE FROM balance_checks WHERE bank_account_id = ?').run(sourceId);
    saveBankAlias(db, source.name, targetId);
    db.prepare('UPDATE interest_marks SET bank_account_id = ? WHERE bank_account_id = ?').run(targetId, sourceId);
    // Gleiches Datum: die Änderung des Ziels gilt, die der Quelle fällt mit ihr weg.
    db.prepare('UPDATE OR IGNORE bank_rate_changes SET bank_account_id = ? WHERE bank_account_id = ?').run(targetId, sourceId);
    db.prepare('DELETE FROM bank_accounts WHERE id = ?').run(sourceId);
    db.prepare(
      'UPDATE bank_accounts SET iban = COALESCE(iban, ?), institution = COALESCE(institution, ?), account_id = COALESCE(account_id, ?) WHERE id = ?',
    ).run(source.iban, source.institution, source.accountId, targetId);
  })();
  return getBankAccount(db, targetId);
}
