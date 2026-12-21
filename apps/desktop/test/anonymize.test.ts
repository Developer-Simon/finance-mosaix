import path from 'node:path';
import type { AnonymizeResult } from '@mosaix/anonymize';
import { describe, expect, test, vi } from 'vitest';
import { createAnonymizeHandlers, issueUrl, type AnonymizeDeps } from '../src/main/anonymize';

// path.join normalisiert den Trenner, damit die Attrappe unter Windows (\) und POSIX (/) gleich vergleicht.
const SUB = path.join('/', 'submissions');
const DAY = 24 * 60 * 60 * 1000;
const PDF_MAGIC = new TextEncoder().encode('%PDF-1.7 Testdaten');

function fakeFs() {
  const files = new Map<string, Uint8Array | string>();
  const dirs = new Set<string>();
  return {
    files,
    dirs,
    async mkdir(dir: string) {
      dirs.add(dir);
    },
    async writeFile(file: string, data: Uint8Array | string) {
      files.set(file, data);
    },
    async rm(dir: string) {
      for (const key of [...files.keys()]) if (key.startsWith(dir + path.sep)) files.delete(key);
      for (const d of [...dirs]) if (d === dir || d.startsWith(dir + path.sep)) dirs.delete(d);
    },
    async listDir(dir: string) {
      const names = new Set<string>();
      for (const d of dirs) if (path.dirname(d) === dir) names.add(path.basename(d));
      return [...names];
    },
  };
}

const OK: AnonymizeResult = {
  ok: true,
  pdf: new Uint8Array([1, 2, 3]),
  items: [],
  layout: 'Zeile eins',
  replacements: 3,
  profile: undefined,
  report: 'Bericht ohne Originalwerte',
};

function setup(overrides: Partial<AnonymizeDeps> = {}, result: AnonymizeResult = OK) {
  const fs = fakeFs();
  const anonymize = vi.fn(async () => result);
  const openExternal = vi.fn(async () => {});
  const showItem = vi.fn();
  const deps: AnonymizeDeps = {
    anonymize: anonymize as unknown as AnonymizeDeps['anonymize'],
    submissionsDir: SUB,
    now: () => 1_700_000_000_000,
    mkdir: fs.mkdir,
    writeFile: fs.writeFile,
    rm: fs.rm,
    listDir: fs.listDir,
    openExternal,
    showItem,
    ...overrides,
  };
  return { handlers: createAnonymizeHandlers(deps), fs, anonymize, openExternal, showItem };
}

describe('anonymize', () => {
  test('ok: writes exactly three files into a folder under submissionsDir and returns no report', async () => {
    const { handlers, fs } = setup();
    const reply = await handlers.anonymize(PDF_MAGIC, []);
    const id = '1700000000000';
    const folder = path.join(SUB, id);
    expect(reply).toStrictEqual({ ok: true, pdf: OK.pdf, replacements: 3, folder });
    expect(reply).not.toHaveProperty('layout');
    expect(reply).not.toHaveProperty('report');
    expect(reply).not.toHaveProperty('items');
    expect([...fs.files.keys()].sort()).toStrictEqual(
      [
        `statement-${id}.anon.items.json`,
        `statement-${id}.anon.layout.txt`,
        `statement-${id}.anon.pdf`,
      ]
        .map((f) => path.join(folder, f))
        .sort(),
    );
  });

  test('input bytes carry no file name, and no written path or issue URL contains a name', async () => {
    const { handlers, fs, anonymize } = setup();
    const reply = await handlers.anonymize(PDF_MAGIC, ['Mustermann']);
    expect(anonymize).toHaveBeenCalledWith(PDF_MAGIC, { names: ['Mustermann'] });
    expect(reply.ok).toBe(true);
    for (const file of fs.files.keys()) expect(file).not.toContain('Mustermann');
    expect(issueUrl(path.basename((reply as { folder: string }).folder))).not.toContain('Mustermann');
  });

  test('leak: returns only reason and count, writes nothing, keeps the report in memory until the next success', async () => {
    const report = 'Bericht: Mustermann 1.234,56';
    const { handlers, fs } = setup({}, { ok: false, reason: 'leak', leaks: 2, profile: undefined, report });
    const reply = await handlers.anonymize(PDF_MAGIC, ['Mustermann']);
    expect(reply).toStrictEqual({ ok: false, reason: 'leak', leaks: 2 });
    expect(fs.files.size).toBe(0);
    expect(handlers.leakReport()).toBe(report);

    const ok = setup();
    await ok.handlers.anonymize(PDF_MAGIC, []);
    expect(ok.handlers.leakReport()).toBeNull();
  });

  test('no-text and unreadable results pass through without writing', async () => {
    const noText = setup({}, { ok: false, reason: 'no-text' });
    expect(await noText.handlers.anonymize(PDF_MAGIC, [])).toStrictEqual({ ok: false, reason: 'no-text' });
    expect(noText.fs.files.size).toBe(0);
  });

  test('an exception in anonymize becomes unreadable and its message is not passed on', async () => {
    const { handlers, fs, anonymize } = setup();
    anonymize.mockRejectedValueOnce(new Error('Mustermann im Text'));
    const reply = await handlers.anonymize(PDF_MAGIC, []);
    expect(reply).toStrictEqual({ ok: false, reason: 'unreadable' });
    expect(JSON.stringify(reply)).not.toContain('Mustermann');
    expect(fs.files.size).toBe(0);
  });

  test('a failed write removes the new folder and rethrows without the document content', async () => {
    const { handlers, fs } = setup({
      writeFile: async () => {
        throw new Error('disk full');
      },
    });
    await expect(handlers.anonymize(PDF_MAGIC, [])).rejects.toThrow('disk full');
    expect(fs.dirs.size).toBe(0);
  });

  test('bad input is rejected without calling anonymize', async () => {
    const { handlers, anonymize } = setup();
    expect(await handlers.anonymize('%PDF', [])).toStrictEqual({ ok: false, reason: 'bad-input' });
    expect(await handlers.anonymize(PDF_MAGIC, 'Mustermann')).toStrictEqual({ ok: false, reason: 'bad-input' });
    expect(await handlers.anonymize(PDF_MAGIC, [42])).toStrictEqual({ ok: false, reason: 'bad-input' });
    expect(anonymize).not.toHaveBeenCalled();
  });

  test('more than 20 MB is too-large', async () => {
    const { handlers, anonymize } = setup();
    const big = new Uint8Array(20 * 1024 * 1024 + 1);
    expect(await handlers.anonymize(big, [])).toStrictEqual({ ok: false, reason: 'too-large' });
    expect(anonymize).not.toHaveBeenCalled();
  });

  test('bytes without %PDF at the start are not-pdf', async () => {
    const { handlers, anonymize } = setup();
    expect(await handlers.anonymize(new TextEncoder().encode('Hallo Welt'), [])).toStrictEqual({
      ok: false,
      reason: 'not-pdf',
    });
    expect(anonymize).not.toHaveBeenCalled();
  });

  test('names: trimmed, empty dropped, at most 10 entries of 100 characters', async () => {
    const { handlers, anonymize } = setup();
    const names = ['  Max  ', ' ', 'x'.repeat(150), ...Array.from({ length: 10 }, (_, i) => `N${i}`)];
    await handlers.anonymize(PDF_MAGIC, names);
    expect(anonymize).toHaveBeenCalledWith(PDF_MAGIC, {
      names: ['Max', 'x'.repeat(100), ...Array.from({ length: 8 }, (_, i) => `N${i}`)],
    });
  });

  test('two runs with the same timestamp get different folders; discarding the first keeps the second', async () => {
    const { handlers, fs } = setup();
    const first = (await handlers.anonymize(PDF_MAGIC, [])) as { folder: string };
    const second = (await handlers.anonymize(PDF_MAGIC, [])) as { folder: string };
    expect(second.folder).not.toBe(first.folder);
    expect(path.basename(second.folder)).toBe('1700000000000-2');
    await handlers.discard(first.folder);
    expect(fs.dirs.has(second.folder)).toBe(true);
    expect(fs.dirs.has(first.folder)).toBe(false);
  });

  test('parallel runs with the same timestamp get different folders, each with three files', async () => {
    const { handlers, fs } = setup();
    const [a, b] = (await Promise.all([
      handlers.anonymize(PDF_MAGIC, []),
      handlers.anonymize(PDF_MAGIC, []),
    ])) as { folder: string }[];
    expect(a?.folder).toBeDefined();
    expect(b?.folder).toBeDefined();
    expect(a?.folder).not.toBe(b?.folder);
    for (const reply of [a, b]) {
      const id = path.basename(reply!.folder);
      const names = [...fs.files.keys()].filter((f) => path.dirname(f) === reply!.folder).map((f) => path.basename(f));
      expect(names.sort()).toStrictEqual(
        [`statement-${id}.anon.items.json`, `statement-${id}.anon.layout.txt`, `statement-${id}.anon.pdf`],
      );
    }
  });
});

describe('folder access', () => {
  test('reveal, discard and openIssue reject paths the handler did not deliver', async () => {
    const { handlers, fs, openExternal, showItem } = setup();
    const reply = (await handlers.anonymize(PDF_MAGIC, [])) as { folder: string };
    const forged = [
      path.join(SUB, '..', 'evil'),
      `${SUB}/../1700000000000`,
      '/etc',
      path.join(SUB, '..', '..', 'home'),
      reply.folder + '/..',
    ];
    for (const bad of [...forged, 42, undefined]) {
      expect(() => handlers.reveal(bad)).toThrow(TypeError);
      await expect(handlers.discard(bad)).rejects.toThrow(TypeError);
      await expect(handlers.openIssue(bad)).rejects.toThrow(TypeError);
    }
    expect(showItem).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
    expect(fs.dirs.has(reply.folder)).toBe(true);
  });

  test('reveal shows a delivered folder; discard removes it and a second discard is refused', async () => {
    const { handlers, fs, showItem } = setup();
    const reply = (await handlers.anonymize(PDF_MAGIC, [])) as { folder: string };
    handlers.reveal(reply.folder);
    expect(showItem).toHaveBeenCalledWith(reply.folder);
    await handlers.discard(reply.folder);
    expect(fs.dirs.has(reply.folder)).toBe(false);
    await expect(handlers.discard(reply.folder)).rejects.toThrow(TypeError);
  });

  test('openIssue opens the issue URL for the delivered folder id', async () => {
    const { handlers, openExternal } = setup();
    const reply = (await handlers.anonymize(PDF_MAGIC, [])) as { folder: string };
    await handlers.openIssue(reply.folder);
    expect(openExternal).toHaveBeenCalledWith(issueUrl('1700000000000'));
  });
});

describe('issueUrl', () => {
  test('uses the fixed base and the encoded title', () => {
    const url = issueUrl('1700000000000');
    expect(
      url.startsWith('https://github.com/Developer-Simon/finance-mosaix/issues/new?template=bank-sample.md&title='),
    ).toBe(true);
    expect(url).toBe(
      'https://github.com/Developer-Simon/finance-mosaix/issues/new?template=bank-sample.md&title=' +
        encodeURIComponent('Bank sample: statement-1700000000000.anon.pdf'),
    );
  });
});

describe('cleanup', () => {
  test('removes old folders (with or without suffix) and keeps new and foreign entries', async () => {
    const { handlers, fs } = setup({ now: () => 10 * DAY });
    const old = String(10 * DAY - 8 * DAY);
    const recent = String(10 * DAY - 1 * DAY);
    for (const name of [old, `${old}-2`, recent, 'fremd', 'x-y']) fs.dirs.add(path.join(SUB, name));
    await handlers.cleanup(7 * DAY);
    expect([...fs.dirs].sort()).toStrictEqual(
      [path.join(SUB, recent), path.join(SUB, 'fremd'), path.join(SUB, 'x-y')].sort(),
    );
  });
});
