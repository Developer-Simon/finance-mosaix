import { expect, test } from 'vitest';
import { CORE_VERSION_TAG } from '../src/index';

test('core package loads', () => {
  expect(CORE_VERSION_TAG).toBe('mosaix-core');
});
