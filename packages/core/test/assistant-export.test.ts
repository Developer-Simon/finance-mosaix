import { expect, test } from 'vitest';
import * as assistant from '@mosaix/core/assistant';

test('der Einstieg liefert den Kern und keine Zuschneide-Helfer', () => {
  expect(assistant.Conversation).toBeTypeOf('function');
  expect(assistant.TOOLS).toBeDefined();
  expect(assistant.DEFAULT_SCOPE).toBeDefined();
  expect(assistant.readScope).toBeTypeOf('function');
  expect(assistant.writeScope).toBeTypeOf('function');
  expect(assistant.canSend).toBeTypeOf('function');
  expect(assistant.hasConsent).toBeTypeOf('function');
  expect(assistant.grantConsent).toBeTypeOf('function');
  expect(assistant.attachRows).toBeTypeOf('function');
  expect(assistant.withheldCount).toBeTypeOf('function');
  expect(assistant.loadBalanceCase).toBeTypeOf('function');
  expect(assistant.caseStarts).toBeTypeOf('function');
  expect(assistant.balanceCasePayload).toBeTypeOf('function');
  expect(assistant.CASE_LIMIT).toBeTypeOf('number');
  expect(assistant.fixIsStale).toBeTypeOf('function');
  expect(assistant.readObscure).toBeTypeOf('function');
  expect(assistant.writeObscure).toBeTypeOf('function');
  expect(assistant).not.toHaveProperty('Anonymizer');
  expect(assistant).not.toHaveProperty('projectRows');
  expect(assistant).not.toHaveProperty('maskText');
});
