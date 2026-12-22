import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: 'src/main/index.ts',
          server: '../../packages/server/src/bin.ts',
          'mcp-proxy': '../../packages/server/src/assistant/proxy-bin.ts',
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: 'src/preload/index.ts' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react()],
  },
});
