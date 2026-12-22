import type { Db } from '../db/database';
import type { DataScope, ScopeField } from './types';

const SCOPE_KEY = 'assistant_scope';
const CONSENT_KEY = 'assistant_consent';

const FIELD_KEYS: ScopeField[] = ['counterparty', 'purpose', 'direction', 'amount', 'date', 'account'];

/** Vorgaben je Buch: Gegenpartei, Zweck und Richtung an; Betrag, Datum, Konto und Beispiele aus. */
export const DEFAULT_SCOPE: DataScope = {
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
  examples: false,
};

const copyScope = (scope: DataScope): DataScope => ({ fields: { ...scope.fields }, examples: scope.examples });

/** Liest die Freigaben aus meta. Fehlt ein Eintrag oder ist er unvollständig, gelten die Vorgaben. */
export function readScope(db: Db): DataScope {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(SCOPE_KEY) as { value: string } | undefined;
  if (!row) return copyScope(DEFAULT_SCOPE);
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.value);
  } catch {
    return copyScope(DEFAULT_SCOPE);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return copyScope(DEFAULT_SCOPE);
  const { fields, examples } = parsed as { fields?: Record<string, unknown>; examples?: unknown };
  if (typeof fields !== 'object' || fields === null || typeof examples !== 'boolean') return copyScope(DEFAULT_SCOPE);
  if (!FIELD_KEYS.every((key) => typeof fields[key] === 'boolean')) return copyScope(DEFAULT_SCOPE);
  return {
    fields: Object.fromEntries(FIELD_KEYS.map((key) => [key, fields[key] as boolean])) as Record<ScopeField, boolean>,
    examples,
  };
}

/** Speichert die Freigaben je Buch in meta. */
export function writeScope(db: Db, scope: DataScope): void {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(SCOPE_KEY, JSON.stringify(scope));
}

/** Wahr, wenn mindestens eine Angabe je Umsatz freigegeben ist. Beispiele allein reichen nicht. */
export function canSend(scope: DataScope): boolean {
  return FIELD_KEYS.some((key) => scope.fields[key]);
}

/** Liest die Liste der bestätigten Anschlussarten. Kaputte Einträge zählen als leer. */
function readConsent(db: Db): string[] {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(CONSENT_KEY) as { value: string } | undefined;
  if (!row) return [];
  try {
    const parsed: unknown = JSON.parse(row.value);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : [];
  } catch {
    return [];
  }
}

/** Wahr, wenn die Anschlussart bestätigt ist. */
export function hasConsent(db: Db, connector: string): boolean {
  return readConsent(db).includes(connector);
}

/** Bestätigt eine Anschlussart. Ein kaputter Eintrag wird dabei neu geschrieben. */
export function grantConsent(db: Db, connector: string): void {
  const list = readConsent(db);
  if (!list.includes(connector)) list.push(connector);
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(CONSENT_KEY, JSON.stringify(list));
}
