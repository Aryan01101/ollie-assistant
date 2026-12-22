// ollie-trash <path...>: move files/folders to the Recycle Bin (agents must use this instead of rm/del).
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const paths = process.argv.slice(2).map((p) => resolve(p));
if (!paths.length) { console.error('usage: ollie-trash <path...>'); process.exit(2); }
const missing = paths.filter((p) => !existsSync(p));
if (missing.length) { console.error(`not found: ${missing.join(', ')}`); process.exit(1); }

for (const p of paths) {
  const fn = statSync(p).isDirectory() ? 'DeleteDirectory' : 'DeleteFile';
  // path passed via env, never interpolated into the script
  execFileSync('powershell', ['-NoProfile', '-Command',
    `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${fn}($env:OLLIE_TRASH, 'OnlyErrorDialogs', 'SendToRecycleBin')`],
    { env: { ...process.env, OLLIE_TRASH: p }, stdio: 'inherit' });
  console.log(`recycled: ${p}`);
}
