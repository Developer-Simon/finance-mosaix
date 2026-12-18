import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ConfigError, startFromEnv } from '../src/main';

const TOKEN = 'b'.repeat(64);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-main-'));

test('starts on a free port and stops', async () => {
  const srv = await startFromEnv({ MOSAIX_DATA_DIR: tmp(), MOSAIX_TOKEN: TOKEN, MOSAIX_VERSION: '1.2.3' });
  const res = await fetch(`http://127.0.0.1:${srv.port}/api/health`, { headers: { authorization: `Bearer ${TOKEN}` } });
  expect(await res.json()).toEqual({ ok: true, version: '1.2.3' });
  await srv.stop();
  await expect(fetch(`http://127.0.0.1:${srv.port}/api/health`)).rejects.toThrow();
});

test('refuses missing or short tokens', async () => {
  await expect(startFromEnv({ MOSAIX_DATA_DIR: tmp() })).rejects.toThrow(/MOSAIX_TOKEN/);
  await expect(startFromEnv({ MOSAIX_DATA_DIR: tmp(), MOSAIX_TOKEN: 'kurz' })).rejects.toBeInstanceOf(ConfigError);
  await expect(startFromEnv({ MOSAIX_TOKEN: TOKEN })).rejects.toThrow(/MOSAIX_DATA_DIR/);
});

test('bin prints the ready line and exits cleanly on SIGTERM', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(__dirname, '..', 'src', 'bin.ts')], {
    env: { ...process.env, MOSAIX_DATA_DIR: tmp(), MOSAIX_TOKEN: TOKEN },
  });
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no ready line')), 15000);
    child.stdout.on('data', (d: Buffer) => {
      const m = /MOSAIX_READY port=(\d+)/.exec(d.toString());
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
  });
  expect(port).toBeGreaterThan(0);
  const code = await new Promise<number | null>((resolve) => { child.on('exit', resolve); child.kill('SIGTERM'); });
  if (process.platform !== 'win32') expect(code).toBe(0);
}, 20000);

test('bin exits with 1 when the config is broken', async () => {
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(__dirname, '..', 'src', 'bin.ts')], {
    env: { ...process.env, MOSAIX_DATA_DIR: tmp(), MOSAIX_TOKEN: '' },
  });
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
  expect(await new Promise((resolve) => child.on('exit', resolve))).toBe(1);
  expect(stderr).toMatch(/MOSAIX_TOKEN/);
}, 20000);
