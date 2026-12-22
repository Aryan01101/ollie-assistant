// Ollie follower: a plain Node CLI (no Electron) for a Mac or Linux box. It pulls signed bundles from the PC hub,
// stages them, runs the tests on this OS, and only then switches <root>/current.
// shortcut: it stages and tests code but does not run the Ollie app; running it per OS (npm i && npx electron ., or a Mac build made on the Mac) is a later step.
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFollower } from './core/fleet.mjs';

const USAGE = 'usage: node follower.mjs --hub http://<pc>:47800 --key hub.pem --token <t> [--root ~/ollie-follower] [--name <device>] [--once]';

export const runChecks = (dir) => new Promise((done) => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // when run under a test runner, the child would report to it instead of printing
  const p = spawn(process.execPath, ['--test', 'core/*.test.mjs'], { cwd: dir, env, windowsHide: true, timeout: 10 * 60000 });
  let out = '';
  const keep = (d) => { out = (out + d).slice(-20000); };
  p.stdout.on('data', keep); p.stderr.on('data', keep);
  p.on('error', (e) => done({ ok: false, summary: e.message }));
  p.on('close', (code) => done({ ok: code === 0, summary: out.match(/(?:ℹ|#) (?:pass|fail) \d+/g)?.join(', ') || `exit ${code}` }));
});

export async function main(argv) {
  const { values: a } = parseArgs({ args: argv, options: {
    hub: { type: 'string' }, key: { type: 'string' }, token: { type: 'string' }, root: { type: 'string' }, name: { type: 'string' }, once: { type: 'boolean' },
  } });
  const token = a.token || process.env.OLLIE_FLEET_TOKEN; // env keeps it out of the process list
  if (!a.hub || !a.key || !token) throw new Error(USAGE);
  const root = resolve(a.root || join(homedir(), 'ollie-follower'));
  mkdirSync(root, { recursive: true });
  let version = null;
  try { version = readFileSync(join(root, 'current'), 'utf8').trim(); } catch { /* first run */ }
  const f = createFollower({
    hubUrl: a.hub.replace(/\/+$/, ''), hubKey: readFileSync(a.key, 'utf8'), token, root, version, runChecks,
    name: (a.name || hostname()).replace(/[^\w .-]/g, '-').slice(0, 64), log: console.log,
  });
  const once = () => f.poll().then((r) => { console.log(`${new Date().toISOString()} ${r}`); return r; },
    (e) => { console.error(`${new Date().toISOString()} poll failed: ${e.message}`); return 'error'; });
  if (a.once) return once();
  await once();
  setInterval(once, 15 * 60000);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((r) => { if (r) process.exitCode = ['ok', 'current'].includes(r) ? 0 : 1; },
    (e) => { console.error(e.message); process.exitCode = 2; });
}
