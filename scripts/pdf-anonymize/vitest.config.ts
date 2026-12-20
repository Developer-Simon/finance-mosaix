import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'pdf-anonymize', environment: 'node', include: ['test/**/*.test.ts'] },
});
