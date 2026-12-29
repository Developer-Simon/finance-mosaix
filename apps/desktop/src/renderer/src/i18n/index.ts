import { useSyncExternalStore } from 'react';
import { de, type MessageKey, type Messages } from './de';
import { en } from './en';
import { formatDate } from '../deposits/format';

export type { MessageKey };
export type Locale = 'de' | 'en';

const CATALOGS: Record<Locale, Messages> = { de, en };
const STORAGE_KEY = 'mosaix.locale';

function detect(): Locale {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved === 'de' || saved === 'en') return saved;
  } catch {
    // Storage unavailable: fall back to the browser language.
  }
  return globalThis.navigator?.language?.toLowerCase().startsWith('de') ? 'de' : 'en';
}

let current: Locale = detect();
const listeners = new Set<() => void>();

function applyDocumentLanguage(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = current;
}
applyDocumentLanguage();

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  if (locale === current) return;
  current = locale;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, locale);
  } catch {
    // Not persisted: the choice only lasts for this session.
  }
  applyDocumentLanguage();
  listeners.forEach((l) => l());
}

/** Re-renders the calling component (and the tree it creates) when the language changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getLocale,
  );
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let text = CATALOGS[current][key];
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      // Als Funktion: sonst wirken `$&` und `$$` im Wert als Ersetzungsmuster.
      text = text.replaceAll(`{${name}}`, () => String(value));
    }
  }
  return text;
}

/** Localised text for an API error: by its code when known, otherwise the generic message. */
export function errorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string') {
    const subject = (err as { subject?: unknown }).subject;
    const detailed = `error.${code}.${String(subject)}`;
    const key = (detailed in de ? detailed : `error.${code}`) as MessageKey;
    if (key in de) {
      // Mit Datum, wenn der Fehler eines trägt (etwa „oversold“).
      const date = (err as { date?: unknown }).date;
      return typeof date === 'string' ? t(key, { date: formatDate(date) }) : t(key);
    }
  }
  return t('error.generic', { message: err instanceof Error ? err.message : '' });
}
