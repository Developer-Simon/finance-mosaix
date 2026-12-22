import { runProxy } from './proxy';

// Letztes Argument ist der Pfad der Verbindungsdatei (siehe startCommand und LaunchSpec).
const code = await runProxy({
  connectionFile: process.argv.at(-1) ?? '',
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
});
process.exitCode = code;
