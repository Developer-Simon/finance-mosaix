import path from 'node:path';

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_NAME_LENGTH = 120;
const EXTENSION = '.xlsx';

export interface SaveFileDeps {
  showSaveDialog(opts: {
    defaultPath: string;
    filters: { name: string; extensions: string[] }[];
  }): Promise<{ canceled: boolean; filePath?: string }>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  documentsDir: string;
}

export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, '')
    .trim();
  const stem = cleaned.endsWith(EXTENSION) ? cleaned.slice(0, -EXTENSION.length) : cleaned;
  const base = stem.length > 0 ? stem.slice(0, MAX_NAME_LENGTH - EXTENSION.length) : 'export';
  return base + EXTENSION;
}

export function createSaveFileHandler(
  deps: SaveFileDeps,
): (name: unknown, data: unknown) => Promise<'saved' | 'canceled'> {
  return async (name, data) => {
    if (typeof name !== 'string') throw new TypeError('file name must be a string');
    if (!(data instanceof Uint8Array)) throw new TypeError('file data must be a Uint8Array');
    if (data.byteLength > MAX_BYTES) throw new TypeError('file data exceeds 50 MB');

    const result = await deps.showSaveDialog({
      defaultPath: path.join(deps.documentsDir, safeFileName(name)),
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) return 'canceled';

    await deps.writeFile(result.filePath, data);
    return 'saved';
  };
}
