import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Aufruf des Proxys ohne den Pfad der Verbindungsdatei; der wird als letztes Argument angehängt. */
export interface LaunchSpec { command: string; args: string[]; env: Record<string, string> }
/** config: Inhalt von mcp.json, auch für die Einrichtung der Desktop-App. */
export interface Endpoint { socketPath: string; secret: string; connectionFile: string; configFile: string; config: string }

/** Auftrag an den Agenten, im Startbefehl und zum Einfügen in die Desktop-App. */
export const CHAT_START_PROMPT = 'Operate the chat of the app finance-mosaix: call mcp__finance-mosaix__wait_for_message right away, answer each message with mcp__finance-mosaix__send_reply, then wait again. A waiting call may move to the background: end your turn and never call it a second time while it runs.';

/** Verzeichnis für Socket und Dateien; der Hash trennt Entwicklung und Installation. */
export function endpointDir(dataDir: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  const h = createHash('sha256').update(dataDir).digest('hex').slice(0, 8);
  if (platform === 'linux' && env.XDG_RUNTIME_DIR) {
    if (env.FLATPAK_ID) return path.join(env.XDG_RUNTIME_DIR, 'app', env.FLATPAK_ID, h);
    return path.join(env.XDG_RUNTIME_DIR, 'finance-mosaix', h);
  }
  return path.join(dataDir, 'assistant');
}

/** Schreibt Verbindungs- und MCP-Datei neu; ein Socket aus einem früheren Lauf wird entfernt. */
export function prepareEndpoint(dir: string, launch: LaunchSpec, platform: NodeJS.Platform = process.platform): Endpoint {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (platform !== 'win32') fs.chmodSync(dir, 0o700);
  const socketPath = platform === 'win32'
    ? `\\\\.\\pipe\\finance-mosaix-${randomBytes(8).toString('hex')}`
    : path.join(dir, 'assistant.sock');
  if (platform !== 'win32') fs.rmSync(socketPath, { force: true });
  const secret = randomBytes(32).toString('hex');
  const connectionFile = path.join(dir, 'connection.json');
  const configFile = path.join(dir, 'mcp.json');
  writeSecret(connectionFile, { socketPath, secret });
  const mcpConfig = {
    mcpServers: { 'finance-mosaix': { command: launch.command, args: [...launch.args, connectionFile], env: launch.env } },
  };
  writeSecret(configFile, mcpConfig);
  return { socketPath, secret, connectionFile, configFile, config: JSON.stringify(mcpConfig, null, 2) };
}

/** Löscht Socket und beide Dateien; fehlende Dateien sind kein Fehler. */
export function removeEndpoint(endpoint: Endpoint): void {
  const files = [endpoint.connectionFile, endpoint.configFile];
  if (!endpoint.socketPath.startsWith('\\\\')) files.push(endpoint.socketPath);
  for (const file of files) fs.rmSync(file, { force: true });
}

/** Modell für den Assistenten; Kurzname wie von Claude Code erwartet. */
export type AssistantModel = 'haiku' | 'sonnet' | 'opus';

/** Startbefehl für Claude Code; der Pfad steht in Anführungszeichen, damit Leerzeichen funktionieren. */
export function startCommand(configFile: string, model: AssistantModel | null = 'haiku'): string {
  const modelArg = model === null ? '' : ` --model ${model}`;
  return `claude "${CHAT_START_PROMPT}"${modelArg} --tools=WaitForMcpServers --strict-mcp-config --mcp-config "${configFile}" --permission-mode default --allowedTools=mcp__finance-mosaix`;
}

/** Schreibt über eine temporäre Datei mit Modus 0600 und benennt sie dann um. */
function writeSecret(file: string, value: object): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}
