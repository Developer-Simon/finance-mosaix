import './fallback';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { beforeEach, expect, test, vi } from 'vitest';
import { endpointDir, prepareEndpoint, removeEndpoint, startCommand, type LaunchSpec } from '../../src/assistant/endpoint';
import { listen } from '../../src/assistant/listener';

let dataDir: string;
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-endpoint-')); });

const launch: LaunchSpec = { command: 'node', args: ['proxy.js'], env: { MOSAIX_TEST: '1' } };
const isWindows = process.platform === 'win32';

test('endpointDir nutzt Flatpak-Laufzeitverzeichnis', () => {
  const dir = endpointDir(dataDir, { XDG_RUNTIME_DIR: '/run/user/1000', FLATPAK_ID: 'de.mosaix.App' }, 'linux');
  expect(path.dirname(dir)).toBe(path.join('/run/user/1000', 'app', 'de.mosaix.App'));
  expect(path.basename(dir)).toMatch(/^[0-9a-f]{8}$/);
});

test('endpointDir nutzt XDG_RUNTIME_DIR ohne Flatpak', () => {
  const dir = endpointDir(dataDir, { XDG_RUNTIME_DIR: '/run/user/1000' }, 'linux');
  expect(path.dirname(dir)).toBe(path.join('/run/user/1000', 'finance-mosaix'));
  expect(path.basename(dir)).toMatch(/^[0-9a-f]{8}$/);
});

test('endpointDir fällt auf den Datenordner zurück', () => {
  expect(endpointDir(dataDir, {}, 'linux')).toBe(path.join(dataDir, 'assistant'));
  expect(endpointDir(dataDir, {}, 'win32')).toBe(path.join(dataDir, 'assistant'));
});

test('endpointDir unterscheidet Datenordner anhand des Hashes', () => {
  const env = { XDG_RUNTIME_DIR: '/run/user/1000' };
  expect(endpointDir('/a/dev', env, 'linux')).not.toBe(endpointDir('/a/prod', env, 'linux'));
  expect(endpointDir('/a/dev', env, 'linux')).toBe(endpointDir('/a/dev', env, 'linux'));
});

test('Socket-Pfad im Flatpak bleibt unter 100 Zeichen', () => {
  const dir = endpointDir(dataDir, { XDG_RUNTIME_DIR: '/run/user/1000', FLATPAK_ID: 'de.mosaix.App' }, 'linux');
  expect(path.join(dir, 'assistant.sock').length).toBeLessThan(100);
});

test('Verzeichnis und Dateien haben 0700 und 0600', () => {
  if (isWindows) return;
  const dir = path.join(dataDir, 'assistant');
  const endpoint = prepareEndpoint(dir, launch, 'linux');
  expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
  expect(fs.statSync(endpoint.connectionFile).mode & 0o777).toBe(0o600);
  expect(fs.statSync(endpoint.configFile).mode & 0o777).toBe(0o600);
  removeEndpoint(endpoint);
});

test('zwei Aufrufe liefern verschiedene Geheimnisse und gleiche Dateipfade', () => {
  const dir = path.join(dataDir, 'assistant');
  const first = prepareEndpoint(dir, launch, 'linux');
  const second = prepareEndpoint(dir, launch, 'linux');
  expect(second.secret).not.toBe(first.secret);
  expect(second.secret).toMatch(/^[0-9a-f]{64}$/);
  expect(second.connectionFile).toBe(first.connectionFile);
  expect(second.configFile).toBe(first.configFile);
  expect(second.socketPath).toBe(first.socketPath);
  removeEndpoint(second);
});

test('liegengebliebener Socket wird entfernt', () => {
  if (isWindows) return;
  const dir = path.join(dataDir, 'assistant');
  fs.mkdirSync(dir, { recursive: true });
  const stale = path.join(dir, 'assistant.sock');
  fs.writeFileSync(stale, '');
  prepareEndpoint(dir, launch, 'linux');
  expect(fs.existsSync(stale)).toBe(false);
});

test('connection.json enthält Socket und Geheimnis, mcp.json nicht das Geheimnis', () => {
  const dir = path.join(dataDir, 'assistant');
  const endpoint = prepareEndpoint(dir, launch, 'linux');
  const connection = JSON.parse(fs.readFileSync(endpoint.connectionFile, 'utf8'));
  expect(connection).toEqual({ socketPath: endpoint.socketPath, secret: endpoint.secret });
  const mcp = fs.readFileSync(endpoint.configFile, 'utf8');
  expect(mcp).not.toContain(endpoint.secret);
  expect(JSON.parse(mcp)).toEqual({
    mcpServers: { 'finance-mosaix': { command: 'node', args: ['proxy.js', endpoint.connectionFile], env: { MOSAIX_TEST: '1' } } },
  });
  removeEndpoint(endpoint);
});

test('removeEndpoint löscht alle Dateien und verträgt fehlende', () => {
  const dir = path.join(dataDir, 'assistant');
  const endpoint = prepareEndpoint(dir, launch, 'linux');
  removeEndpoint(endpoint);
  expect(fs.existsSync(endpoint.connectionFile)).toBe(false);
  expect(fs.existsSync(endpoint.configFile)).toBe(false);
  expect(() => removeEndpoint(endpoint)).not.toThrow();
});

test('startCommand quotet den Pfad mit Leerzeichen und Umlauten', () => {
  const prompt = 'Operate the chat of the app finance-mosaix: call mcp__finance-mosaix__wait_for_message right away, answer each message with mcp__finance-mosaix__send_reply, then wait again. A waiting call may move to the background: end your turn and never call it a second time while it runs.';
  expect(startCommand('C:\\Users\\Jörg Müller\\mcp.json')).toBe(
    `claude "${prompt}" --model haiku --tools=WaitForMcpServers --strict-mcp-config --mcp-config "C:\\Users\\Jörg Müller\\mcp.json" --permission-mode default --allowedTools=mcp__finance-mosaix`,
  );
});

test('startCommand nutzt standardmäßig haiku', () => {
  expect(startCommand('/x/mcp.json')).toContain('"Operate the chat of the app finance-mosaix:');
  expect(startCommand('/x/mcp.json')).toContain('" --model haiku --tools=WaitForMcpServers');
});

test('startCommand übernimmt sonnet', () => {
  expect(startCommand('/x/mcp.json', 'sonnet')).toContain('" --model sonnet --tools=WaitForMcpServers');
});

test('startCommand ohne Modell lässt --model weg', () => {
  const command = startCommand('/x/mcp.json', null);
  expect(command).not.toContain('--model');
  expect(command).toContain('" --tools=WaitForMcpServers');
});

test('after listening, an accept error on the server does not crash the process', async () => {
  const dir = path.join(dataDir, 'listen');
  const endpoint = prepareEndpoint(dir, launch);
  const create = vi.spyOn(net, 'createServer');
  const listener = await listen(endpoint, () => {});
  const server = create.mock.results[0]!.value as net.Server;
  expect(() => server.emit('error', new Error('accept failed'))).not.toThrow();
  create.mockRestore();
  await listener.close();
});
