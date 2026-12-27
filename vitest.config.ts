import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./vitest.global-setup.ts'],
    projects: ['packages/*', 'apps/*', 'apps/desktop/vitest.renderer.config.mts', 'scripts/pdf-anonymize'],
  },
});
