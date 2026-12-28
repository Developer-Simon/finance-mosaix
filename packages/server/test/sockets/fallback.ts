// Schaltet Unix-Sockets auf TCP um, wenn die Sandbox sie sperrt (Patch in unix-over-tcp.ts).
import { inject } from 'vitest';
import { patchUnixSockets } from './unix-over-tcp';

if (!inject('unixSockets')) patchUnixSockets();
