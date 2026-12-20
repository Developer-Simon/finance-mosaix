import { describe, expect, test, vi } from 'vitest';
import { isAllowedNavigation } from '../src/main/security';
import { applyThemeChoice, assertTrustedSender } from '../src/main/settings';

test.each([
  ['http://127.0.0.1:4711/buchungen', true],
  ['http://127.0.0.1:4712/', false],
  ['http://localhost:4711/', false],
  ['https://example.com/', false],
  ['javascript:alert(1)', false],
  ['kein url', false],
])('%s → %s', (url, ok) => {
  expect(isAllowedNavigation(url, 'http://127.0.0.1:4711')).toBe(ok);
});

describe('theme IPC guard', () => {
  const appOrigin = 'http://127.0.0.1:4711';

  test('rejects a foreign or missing sender', () => {
    expect(() => assertTrustedSender('https://example.com/', appOrigin)).toThrow();
    expect(() => assertTrustedSender(undefined, appOrigin)).toThrow();
    expect(() => assertTrustedSender(`${appOrigin}/buchungen`, appOrigin)).not.toThrow();
  });

  test('set-theme from a foreign sender applies nothing', () => {
    const apply = vi.fn();
    expect(() => applyThemeChoice({ senderUrl: 'https://example.com/', appOrigin, apply }, 'dark')).toThrow();
    expect(apply).not.toHaveBeenCalled();
  });

  test('set-theme rejects unknown values and applies known ones', () => {
    const apply = vi.fn();
    expect(() => applyThemeChoice({ senderUrl: appOrigin, appOrigin, apply }, 'pink')).toThrow();
    expect(apply).not.toHaveBeenCalled();
    applyThemeChoice({ senderUrl: appOrigin, appOrigin, apply }, 'light');
    expect(apply).toHaveBeenCalledWith('light');
  });
});
