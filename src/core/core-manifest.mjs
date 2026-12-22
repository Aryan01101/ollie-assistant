// Protected-core manifest: hashes of the safety files and regions a self-upgrade may not change without the user's 'core' approval.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const MANIFEST = 'src/core/protected-core.json';
// Paths are relative to the repo root. 'file#name' is the text between '// <protected name>' and '// </protected name>'.
export const PROTECTED_CORE = [
  'src/core/guard.mjs', 'src/core/guard.test.mjs', 'src/hooks/pretool.mjs', 'src/hooks/pretool.test.mjs',
  'src/core/agent-settings.mjs', 'src/core/ctx.mjs', 'src/mcp/approve.mjs', 'src/bin/ollie-trash.mjs', 'src/bin/ollie-trash.cmd',
  'src/core/stop.mjs', 'src/core/stop.test.mjs',
  'src/core/blocker.mjs', 'src/core/blocker.test.mjs',
  'src/core/outbox.mjs', 'src/core/outbox.test.mjs',
  'src/core/sign.mjs', 'src/core/sign.test.mjs',
  'src/core/upgrade.mjs', 'src/core/upgrade.test.mjs', // the test and approval gate itself
  'src/core/identity.md',
  // The capacity budget and its judge, and the yield and usage they rely on: an upgrade must not raise the caps or weaken the judge.
  'src/core/ideas.mjs', 'src/core/ideas.test.mjs', 'src/core/capacity.json',
  'src/core/yield.mjs', 'src/core/yield.test.mjs', 'src/core/usage.mjs', 'src/core/usage.test.mjs',
  // The wiring that enforces or sends: the stop checks and kill filter call sites, mail scopes and drafts, the scout's job limits,
  // the agent launch (hook settings and env), and what npm runs at build time.
  'src/core/coach.mjs', 'src/core/mail.mjs', 'src/core/scout.mjs', 'src/core/agent.mjs', 'src/package.json', 'src/package-lock.json',
  'src/core/core-manifest.mjs', 'src/core/core-manifest.test.mjs', MANIFEST,
  // Config and plugin loading decide data paths, feature switches and which code runs in the main process.
  'src/core/config.mjs', 'src/core/plugins.mjs',
  'src/main.mjs#stop-cmd', 'src/main.mjs#stop-chat', 'src/main.mjs#stop-bar', 'src/main.mjs#settings-guard', 'src/main.mjs#hook-selftest',
  'src/main.mjs#outbox-send', 'src/main.mjs#upgrade-gate', 'src/main.mjs#stop-wiring', 'src/main.mjs#boot-rescue',
  'src/core/engine.mjs#always-ok', 'src/core/engine.mjs#job-limits',
  'scripts/watchdog.cmd', 'scripts/lock-ollie.ps1', 'scripts/refresh-known-good.cmd',
];

// Exactly one start and one end marker: a decoy copy placed earlier must not hide an edit to the real region.
// The line before and the line after are part of it: the region can't be moved, wrapped, or followed by an override unnoticed.
export function regionText(text, name) {
  const [a, b] = [`// <protected ${name}>`, `// </protected ${name}>`];
  if (text.split(a).length !== 2 || text.split(b).length !== 2) return null;
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.includes(a)), j = lines.findIndex((l) => l.includes(b));
  return j > i ? lines.slice(Math.max(0, i - 1), j + 2).join('\n') : null;
}

// read(root, file) -> text or null. The default reads the disk; the upgrade gate passes one that reads a commit's blobs.
const readDisk = (root, f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return null; } };
const sha = (s) => createHash('sha256').update(s).digest('hex');

// { entry: sha256 | 'missing' }. CRLF is normalised, so a checkout's line endings are not a change.
export function hashCore(root, list = PROTECTED_CORE, read = readDisk) {
  const out = {};
  for (const e of list) {
    const [file, region] = e.split('#');
    const t = read(root, file)?.replace(/\r\n/g, '\n') ?? null;
    const body = t != null && region ? regionText(t, region) : t;
    out[e] = body == null ? 'missing' : sha(body);
  }
  return out;
}

const canon = (o) => JSON.stringify(Object.keys(o ?? {}).sort().map((k) => [k, o[k]]));

// Entries that differ from the manifest. The manifest file can't hash itself, so it counts as changed unless it equals `manifest`.
export function diffCore(manifest, root, list = PROTECTED_CORE, read = readDisk) {
  const now = hashCore(root, list.filter((e) => e !== MANIFEST), read);
  const changed = [...new Set([...list.filter((e) => e !== MANIFEST), ...Object.keys(manifest ?? {})])].filter((e) => now[e] !== manifest?.[e] || now[e] === undefined);
  let onDisk; try { onDisk = JSON.parse(read(root, MANIFEST)); } catch { onDisk = null; }
  if (list.includes(MANIFEST) && canon(onDisk) !== canon(manifest)) changed.push(MANIFEST);
  return changed;
}
