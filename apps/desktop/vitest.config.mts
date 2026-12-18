import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'desktop-main',
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
