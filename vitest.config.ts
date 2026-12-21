import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'apps/desktop/vitest.renderer.config.mts', 'scripts/pdf-anonymize'],
  },
});
