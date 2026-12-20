import fs from 'node:fs';
import path from 'node:path';
import { isAllowedNavigation } from './security';

export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  theme: Theme;
}

const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

export function readSettings(file: string): Settings {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    const theme = (parsed as { theme?: unknown } | null)?.theme;
    return { theme: isTheme(theme) ? theme : 'system' };
  } catch {
    return { theme: 'system' };
  }
}

export function writeSettings(file: string, settings: Settings): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(settings));
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function assertTrustedSender(senderUrl: string | undefined, appOrigin: string): void {
  if (!senderUrl || !isAllowedNavigation(senderUrl, appOrigin)) {
    throw new Error('theme IPC rejected: untrusted sender');
  }
}

export function applyThemeChoice(
  deps: { senderUrl: string | undefined; appOrigin: string; apply: (theme: Theme) => void },
  theme: unknown,
): void {
  assertTrustedSender(deps.senderUrl, deps.appOrigin);
  if (!isTheme(theme)) throw new TypeError('unknown theme value');
  deps.apply(theme);
}
