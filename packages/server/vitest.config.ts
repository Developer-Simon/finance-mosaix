import { defineConfig } from 'vitest/config';

// Die Tests schreiben in echte SQLite-Dateien; Windows-Runner brauchen dafür gelegentlich das Zehnfache.
export default defineConfig({
  test: {
    name: 'server',
    environment: 'node',
    testTimeout: 30_000,
    setupFiles: ['../core/test/fast-sqlite.ts'],
    globalSetup: ['./test/sockets/probe.ts'],
  },
});
