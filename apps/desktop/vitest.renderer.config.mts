import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    name: 'desktop-renderer',
    environment: 'jsdom',
    globals: true,
    setupFiles: ['test/renderer/setup.ts'],
    include: ['test/renderer/**/*.test.tsx'],
  },
});
