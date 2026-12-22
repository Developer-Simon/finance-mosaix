/** Einrichtung weiterer Agenten. Formate laut Dokumentation der Programme; „~“ ist der Benutzerordner. */

export interface ServerEntry { command: string; args: string[]; env: Record<string, string> }

export type OtherAgentId = 'copilot' | 'codex' | 'antigravity' | 'goose' | 'lmstudio' | 'generic';

export interface OtherAgent {
  id: OtherAgentId;
  name: string;                                       // Eigenname, nicht übersetzt; leer bei 'generic'
  file: string;                                       // Konfigurationsdatei, leer bei 'generic'
  format: 'mcpServers' | 'copilot' | 'toml' | 'yaml';
}

export const OTHER_AGENTS: readonly OtherAgent[] = [
  { id: 'codex', name: 'OpenAI Codex', file: '~/.codex/config.toml', format: 'toml' },
  { id: 'copilot', name: 'GitHub Copilot', file: '~/.copilot/mcp-config.json', format: 'copilot' },
  { id: 'antigravity', name: 'Google Antigravity', file: '~/.gemini/config/mcp_config.json', format: 'mcpServers' },
  { id: 'goose', name: 'Goose', file: '~/.config/goose/config.yaml', format: 'yaml' },
  { id: 'lmstudio', name: 'LM Studio', file: '~/.lmstudio/mcp.json', format: 'mcpServers' },
  { id: 'generic', name: '', file: '', format: 'mcpServers' },
];

/** Befehl, Argumente und Umgebung aus dem mcpServers-Eintrag der App. null, wenn er nicht lesbar ist. */
export function serverEntry(config: string): ServerEntry | null {
  try {
    const parsed = JSON.parse(config) as { mcpServers?: Record<string, Partial<ServerEntry>> };
    const entry = parsed.mcpServers?.['finance-mosaix'];
    if (typeof entry?.command !== 'string') return null;
    return { command: entry.command, args: entry.args ?? [], env: entry.env ?? {} };
  } catch {
    return null;
  }
}

// JSON-Zeichenketten sind auch in TOML und YAML gültig.
const quote = (value: string) => JSON.stringify(value);

/** Text zum Einfügen in die Konfigurationsdatei des Programms. */
export function snippet(agent: OtherAgent, config: string): string {
  const entry = serverEntry(config);
  if (entry === null || agent.format === 'mcpServers') return config;
  const env = Object.entries(entry.env);
  if (agent.format === 'copilot') {
    const server = { type: 'local', ...entry, tools: ['*'] };
    return JSON.stringify({ mcpServers: { 'finance-mosaix': server } }, null, 2);
  }
  if (agent.format === 'toml') {
    return [
      '[mcp_servers.finance-mosaix]',
      `command = ${quote(entry.command)}`,
      `args = [${entry.args.map(quote).join(', ')}]`,
      ...(env.length > 0 ? ['', '[mcp_servers.finance-mosaix.env]', ...env.map(([k, v]) => `${k} = ${quote(v)}`)] : []),
    ].join('\n');
  }
  return [
    'extensions:',
    '  finance-mosaix:',
    '    type: stdio',
    '    name: finance-mosaix',
    `    cmd: ${quote(entry.command)}`,
    '    args:',
    ...entry.args.map((arg) => `      - ${quote(arg)}`),
    ...(env.length > 0 ? ['    envs:', ...env.map(([k, v]) => `      ${k}: ${quote(v)}`)] : []),
    '    timeout: 300',
    '    enabled: true',
  ].join('\n');
}
