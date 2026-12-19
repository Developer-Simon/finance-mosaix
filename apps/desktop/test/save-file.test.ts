import path from 'node:path';
import { expect, test } from 'vitest';
import { createSaveFileHandler, safeFileName } from '../src/main/save-file';

test('safe file names', () => {
  expect(safeFileName('Haushaltsbuch 2026.xlsx')).toBe('Haushaltsbuch 2026.xlsx');
  expect(safeFileName('../a/b:c')).toBe('..abc.xlsx');
  expect(safeFileName('')).toBe('export.xlsx');
});

test('removes control characters and caps the length at 120 characters', () => {
  expect(safeFileName('a\u0001b\u007fc.xlsx')).toBe('abc.xlsx');
  const long = safeFileName('x'.repeat(300));
  expect(long.length).toBe(120);
  expect(long.endsWith('.xlsx')).toBe(true);
});

test('writes the chosen path, reports cancel, rejects bad input', async () => {
  const writes: string[] = [];
  const handler = createSaveFileHandler({
    showSaveDialog: async (o) => ({ canceled: false, filePath: o.defaultPath }),
    writeFile: async (p) => {
      writes.push(p);
    },
    documentsDir: '/home/u/Dokumente',
  });
  expect(await handler('Haushaltsbuch 2026.xlsx', new Uint8Array([1]))).toBe('saved');
  expect(writes).toEqual([path.join('/home/u/Dokumente', 'Haushaltsbuch 2026.xlsx')]);
  const cancel = createSaveFileHandler({
    showSaveDialog: async () => ({ canceled: true }),
    writeFile: async () => {},
    documentsDir: '/x',
  });
  expect(await cancel('a.xlsx', new Uint8Array([1]))).toBe('canceled');
  await expect(handler(42, new Uint8Array([1]))).rejects.toThrow(TypeError);
  await expect(handler('a.xlsx', 'nope')).rejects.toThrow(TypeError);
});

test('passes the Excel filter to the dialog', async () => {
  let seen: { defaultPath: string; filters: { name: string; extensions: string[] }[] } | undefined;
  const handler = createSaveFileHandler({
    showSaveDialog: async (o) => {
      seen = o;
      return { canceled: true };
    },
    writeFile: async () => {},
    documentsDir: '/home/u/Dokumente',
  });
  await handler('Buch.xlsx', new Uint8Array([1]));
  expect(seen).toEqual({
    defaultPath: path.join('/home/u/Dokumente', 'Buch.xlsx'),
    filters: [{ name: 'Excel', extensions: ['xlsx'] }],
  });
});

test('rejects data larger than 50 MB', async () => {
  const handler = createSaveFileHandler({
    showSaveDialog: async () => ({ canceled: true }),
    writeFile: async () => {},
    documentsDir: '/x',
  });
  const tooBig = new Uint8Array(50 * 1024 * 1024 + 1);
  await expect(handler('a.xlsx', tooBig)).rejects.toThrow(TypeError);
});
