import { defineConfig } from 'vitest/config';

// Die Tests schreiben in echte SQLite-Dateien; Windows-Runner brauchen dafür gelegentlich das Zehnfache.
export default defineConfig({ test: { name: 'core', environment: 'node', testTimeout: 30_000, setupFiles: ['test/fast-sqlite.ts'] } });
