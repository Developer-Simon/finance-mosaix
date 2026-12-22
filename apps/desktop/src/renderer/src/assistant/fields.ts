import type { DataScope } from '../api/assistant';
import { t, type MessageKey } from '../i18n';

export type ScopeField = keyof DataScope['fields'];

export const FIELDS: readonly ScopeField[] = ['counterparty', 'purpose', 'direction', 'amount', 'date', 'account'];

export const fieldLabel = (field: ScopeField) => t(`assistant.field.${field}` as MessageKey);

export const anyField = (scope: DataScope) => FIELDS.some((field) => scope.fields[field]);

/** Wert, wie er im gesendeten Text steht; nur die Richtung wird übersetzt. */
export function cellText(field: ScopeField, value: unknown): string {
  if (value === undefined || value === null) return '';
  if (field === 'direction' && (value === 'in' || value === 'out')) return t(`assistant.direction.${value}`);
  return String(value);
}

/** Schlüssel für Einzahl oder Mehrzahl. */
export const counted = (key: string, n: number) =>
  t((n === 1 ? `${key}One` : key) as MessageKey, { n });
