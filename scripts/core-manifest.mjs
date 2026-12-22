// node scripts/core-manifest.mjs --write | --check
// Writes or checks src/core/protected-core.json for the repo this script sits in. Only the integrator (or the user) runs --write.
import { writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROTECTED_CORE, MANIFEST, hashCore, diffCore } from '../src/core/core-manifest.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];
if (mode === '--write') {
  const m = hashCore(root, PROTECTED_CORE.filter((e) => e !== MANIFEST));
  writeFileSync(join(root, MANIFEST), JSON.stringify(m, null, 1) + '\n');
  const missing = Object.keys(m).filter((k) => m[k] === 'missing');
  console.log(`Wrote ${MANIFEST}: ${Object.keys(m).length} entries${missing.length ? `, missing: ${missing.join(', ')}` : ''}`);
} else if (mode === '--check') {
  const changed = diffCore(JSON.parse(readFileSync(join(root, MANIFEST), 'utf8')), root);
  console.log(changed.length ? `Protected core differs from the manifest:\n${changed.join('\n')}` : 'Protected core matches the manifest.');
  process.exitCode = changed.length ? 1 : 0;
} else {
  console.log('Usage: node scripts/core-manifest.mjs --write | --check');
  process.exitCode = 2;
}
