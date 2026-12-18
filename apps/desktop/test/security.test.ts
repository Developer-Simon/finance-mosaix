import { expect, test } from 'vitest';
import { isAllowedNavigation } from '../src/main/security';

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
