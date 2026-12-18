import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    name: 'desktop-renderer',
    environment: 'jsdom',
    globals: true,
    include: ['test/renderer/**/*.test.tsx'],
  },
});
