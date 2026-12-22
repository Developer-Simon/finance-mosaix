/** Startbefehl für den MCP-Proxy; die App gibt ihn dem Server über MOSAIX_ASSISTANT_LAUNCH weiter. */
export interface AssistantLaunch { command: string; args: string[]; env: Record<string, string> }

/** Unter Flatpak läuft der Proxy über flatpak run, weil das Startskript die Variable sonst löscht. */
export function assistantLaunch(opts: { execPath: string; proxyPath: string; flatpakId: string | undefined }): AssistantLaunch {
  if (opts.flatpakId) {
    return {
      command: 'flatpak',
      args: ['run', '--env=ELECTRON_RUN_AS_NODE=1', `--command=${opts.execPath}`, opts.flatpakId, opts.proxyPath],
      env: {},
    };
  }
  return { command: opts.execPath, args: [opts.proxyPath], env: { ELECTRON_RUN_AS_NODE: '1' } };
}
