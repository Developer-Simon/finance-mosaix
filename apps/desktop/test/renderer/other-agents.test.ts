import { describe, expect, test } from 'vitest';
import { OTHER_AGENTS, snippet } from '../../src/renderer/src/assistant/otherAgents';

const entry = { command: 'C:\\Apps\\app "x"', args: ['proxy.js', '/run/c.json'], env: { A: '1' } };
const config = JSON.stringify({ mcpServers: { 'finance-mosaix': entry } });
const agent = (id: string) => OTHER_AGENTS.find((a) => a.id === id)!;

describe('Einträge je Programm', () => {
  test('GitHub Copilot: type local und alle Werkzeuge', () => {
    expect(JSON.parse(snippet(agent('copilot'), config)).mcpServers['finance-mosaix'])
      .toEqual({ type: 'local', ...entry, tools: ['*'] });
  });

  test('Codex: TOML mit maskierten Zeichen und Umgebung', () => {
    expect(snippet(agent('codex'), config)).toBe([
      '[mcp_servers.finance-mosaix]',
      'command = "C:\\\\Apps\\\\app \\"x\\""',
      'args = ["proxy.js", "/run/c.json"]',
      '',
      '[mcp_servers.finance-mosaix.env]',
      'A = "1"',
    ].join('\n'));
  });

  test('Goose: YAML-Erweiterung vom Typ stdio', () => {
    expect(snippet(agent('goose'), config)).toBe([
      'extensions:',
      '  finance-mosaix:',
      '    type: stdio',
      '    name: finance-mosaix',
      '    cmd: "C:\\\\Apps\\\\app \\"x\\""',
      '    args:',
      '      - "proxy.js"',
      '      - "/run/c.json"',
      '    envs:',
      '      A: "1"',
      '    timeout: 300',
      '    enabled: true',
    ].join('\n'));
  });

  test('Antigravity, LM Studio und andere bekommen den mcpServers-Block unverändert', () => {
    for (const id of ['antigravity', 'lmstudio', 'generic']) expect(snippet(agent(id), config)).toBe(config);
  });

  test('ein unlesbarer Eintrag bleibt wie er ist', () => {
    expect(snippet(agent('codex'), 'kein json')).toBe('kein json');
  });
});
