import { runProxy } from './proxy';

// Letztes Argument ist der Pfad der Verbindungsdatei (siehe startCommand und LaunchSpec).
// Ohne top-level await: der Electron-Build der Hauptprozess-Datei ist CJS.
async function main(): Promise<void> {
  const code = await runProxy({
    connectionFile: process.argv.at(-1) ?? '',
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  });
  process.exitCode = code;
}

void main();
