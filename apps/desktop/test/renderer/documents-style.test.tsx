import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

// jsdom rechnet kein Layout; geprüft wird die Regel selbst.
const css = fs.readFileSync(path.join(__dirname, '../../src/renderer/src/styles/documents.css'), 'utf8');

test('the review sections keep the same distance as their own rows', () => {
  const rule = /^\.document-review\s*\{([^}]*)\}/m.exec(css)?.[1] ?? '';
  expect(rule).toContain('display: flex');
  expect(rule).toContain('flex-direction: column');
  expect(rule).toContain('gap: 12px');
});
