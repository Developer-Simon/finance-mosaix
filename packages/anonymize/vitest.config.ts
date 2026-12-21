import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'anonymize', environment: 'node', include: ['test/**/*.test.ts'] },
});
