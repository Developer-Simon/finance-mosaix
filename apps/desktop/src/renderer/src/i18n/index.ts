import { de } from './de';

export type MessageKey = keyof typeof de;

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let text: string = de[key];
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}
