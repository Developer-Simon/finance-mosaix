import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { readSettings, writeSettings } from '../src/main/settings';

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-settings-'));
  file = path.join(dir, 'settings.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a missing file yields the system theme', () => {
  expect(readSettings(file)).toEqual({ theme: 'system' });
});

test('invalid JSON and unknown theme values fall back to the system theme', () => {
  fs.writeFileSync(file, '{');
  expect(readSettings(file)).toEqual({ theme: 'system' });
  fs.writeFileSync(file, '{"theme":"pink"}');
  expect(readSettings(file)).toEqual({ theme: 'system' });
});

test('a failed write throws and leaves no temporary file behind', () => {
  fs.mkdirSync(file);
  expect(() => writeSettings(file, { theme: 'dark' })).toThrow();
  expect(fs.readdirSync(dir)).toEqual(['settings.json']);
});

test('a written theme is read back and no temporary file is left behind', () => {
  writeSettings(file, { theme: 'dark' });
  expect(readSettings(file)).toEqual({ theme: 'dark' });
  expect(fs.readdirSync(dir)).toEqual(['settings.json']);
});
