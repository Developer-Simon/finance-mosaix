import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateOpenApi } from '../src/openapi';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'openapi.json');
const spec = await generateOpenApi();
fs.writeFileSync(out, JSON.stringify(spec, null, 2) + '\n');
console.log(`geschrieben: ${out}`);
