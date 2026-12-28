import type { Db } from '../db/database';
import type { DataScope, ScopeField } from './types';

const SCOPE_KEY = 'assistant_scope';
const CONSENT_KEY = 'assistant_consent';
const OBSCURE_KEY = 'assistant_obscure';

const FIELD_KEYS: ScopeField[] = ['counterparty', 'purpose', 'direction', 'amount', 'date', 'account'];

/** Vorgaben je Buch: Gegenpartei, Zweck und Richtung an; Betrag, Datum, Konto und Beispiele aus. */
export const DEFAULT_SCOPE: DataScope = {
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
  examples: false,
  examplesMonths: 12,
  rows: 'uncategorised',
  replaceRules: false,
  memory: true,
};

/** Freigabestufe: „message“ erlaubt eine Nachricht ohne Umsätze, „rows“ erlaubt Umsätze, „balances“ Differenzfälle. */
export type ConsentLevel = 'message' | 'rows' | 'balances';

const copyScope = (scope: DataScope): DataScope => ({ ...scope, fields: { ...scope.fields } });

/** Neue Werte je Stück prüfen. Ungültige Werte fallen auf die Vorgabe zurück, ohne den Rest zu verwerfen. */
const readNewValues = (parsed: Record<string, unknown>): Pick<DataScope, 'examplesMonths' | 'rows' | 'replaceRules' | 'memory'> => ({
  examplesMonths: parsed.examplesMonths === null ? null : parsed.examplesMonths === 3 || parsed.examplesMonths === 12 ? parsed.examplesMonths : DEFAULT_SCOPE.examplesMonths,
  rows: parsed.rows === 'all' || parsed.rows === 'uncategorised' ? parsed.rows : DEFAULT_SCOPE.rows,
  replaceRules: typeof parsed.replaceRules === 'boolean' ? parsed.replaceRules : DEFAULT_SCOPE.replaceRules,
  memory: typeof parsed.memory === 'boolean' ? parsed.memory : DEFAULT_SCOPE.memory,
});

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
  const record = parsed as Record<string, unknown>;
  const fields = record.fields as Record<string, unknown> | undefined;
  if (typeof fields !== 'object' || fields === null || typeof record.examples !== 'boolean') return copyScope(DEFAULT_SCOPE);
  if (!FIELD_KEYS.every((key) => typeof fields[key] === 'boolean')) return copyScope(DEFAULT_SCOPE);
  return {
    fields: Object.fromEntries(FIELD_KEYS.map((key) => [key, fields[key] as boolean])) as Record<ScopeField, boolean>,
    examples: record.examples,
    ...readNewValues(record),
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

// Ein alter Eintrag ohne Stufe gilt für „message“ und „rows“, nicht für „balances“.
const consentKey = (connector: string, level: ConsentLevel): string => {
  if (level === 'rows') return connector;
  return `${connector}:${level}`;
};

/** Wahr, wenn die Anschlussart auf dieser Stufe bestätigt ist. Vorgabe: Umsätze. „balances“ schließt „message“ ein. */
export function hasConsent(db: Db, connector: string, level: ConsentLevel = 'rows'): boolean {
  const list = readConsent(db);
  if (level === 'balances') return list.includes(consentKey(connector, 'balances'));
  if (level === 'message') {
    return list.includes(connector) || list.includes(consentKey(connector, 'message')) || hasConsent(db, connector, 'balances');
  }
  return list.includes(connector);
}

/** Bestätigt eine Anschlussart auf einer Stufe. Ein kaputter Eintrag wird dabei neu geschrieben. Vorgabe: Umsätze. */
export function grantConsent(db: Db, connector: string, level: ConsentLevel = 'rows'): void {
  const list = readConsent(db);
  const key = consentKey(connector, level);
  if (!list.includes(key)) list.push(key);
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(CONSENT_KEY, JSON.stringify(list));
}

/** Ob Beträge im Assistenten verschleiert werden. Vorgabe: aus. */
export function readObscure(db: Db): boolean {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(OBSCURE_KEY) as { value: string } | undefined;
  return row?.value === 'true';
}

/** Speichert, ob Beträge im Assistenten verschleiert werden. */
export function writeObscure(db: Db, on: boolean): void {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(OBSCURE_KEY, on ? 'true' : 'false');
}
