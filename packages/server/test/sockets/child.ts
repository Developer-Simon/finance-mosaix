// Für per --import gestartete Kindprozesse (z. B. der Proxy): dieselbe Umleitung wie im Test-Worker.
import { patchUnixSockets } from './unix-over-tcp';

patchUnixSockets();
