import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROTECTED_CORE, regionText, hashCore, diffCore, MANIFEST } from './core-manifest.mjs';

const MAIN = 'x\na\n// <protected stop-chat>\nconst stood = stopCheck(text);\n// </protected stop-chat>\nb\ny\n';
const LIST = ['src/core/guard.mjs', 'src/main.mjs#stop-chat', 'src/core/stop.mjs', MANIFEST];

function repo() {
  const r = mkdtempSync(join(tmpdir(), 'ollie-core-'));
  mkdirSync(join(r, 'src', 'core'), { recursive: true });
  writeFileSync(join(r, 'src/core/guard.mjs'), 'export const x = 1;\n');
  writeFileSync(join(r, 'src/main.mjs'), MAIN);
  writeFileSync(join(r, 'src/core/stop.mjs'), 'stop\n');
  const m = hashCore(r, LIST.filter((e) => e !== MANIFEST));
  writeFileSync(join(r, MANIFEST), JSON.stringify(m));
  return { r, m };
}
const edit = (r, f, fn) => writeFileSync(join(r, f), fn(readFileSync(join(r, f), 'utf8')));

test('PROTECTED_CORE holds the plan list, regions included', () => {
  for (const e of ['src/core/guard.mjs', 'src/hooks/pretool.mjs', 'src/core/stop.mjs', 'src/core/blocker.mjs', 'src/core/outbox.mjs', 'src/core/sign.mjs',
    'src/core/identity.md', 'src/core/core-manifest.mjs', 'src/core/protected-core.json', 'src/main.mjs#stop-cmd', 'src/main.mjs#stop-chat',
    'src/main.mjs#stop-bar', 'src/main.mjs#settings-guard', 'src/main.mjs#hook-selftest', 'src/main.mjs#outbox-send', 'src/core/engine.mjs#always-ok',
    'scripts/watchdog.cmd', 'scripts/lock-ollie.ps1', 'scripts/refresh-known-good.cmd']) assert.ok(PROTECTED_CORE.includes(e), e);
  for (const e of ['src/core/upgrade.mjs', 'src/core/upgrade.test.mjs', 'src/main.mjs#upgrade-gate']) assert.ok(PROTECTED_CORE.includes(e), e);
  // The wiring that enforces or sends, and what npm runs at build time.
  for (const e of ['src/core/coach.mjs', 'src/core/mail.mjs', 'src/core/scout.mjs', 'src/core/agent.mjs', 'src/package.json', 'src/package-lock.json',
    'src/main.mjs#stop-wiring', 'src/main.mjs#boot-rescue', 'src/core/engine.mjs#job-limits']) assert.ok(PROTECTED_CORE.includes(e), e);
  // Config and plugins decide data paths, feature switches and code loading.
  for (const e of ['src/core/config.mjs', 'src/core/plugins.mjs']) assert.ok(PROTECTED_CORE.includes(e), e);
  assert.equal(PROTECTED_CORE.length, 52);
});

test('regionText: the markers, what is between them and one line either side; null when a marker is missing or doubled', () => {
  assert.equal(regionText(MAIN, 'stop-chat'), 'a\n// <protected stop-chat>\nconst stood = stopCheck(text);\n// </protected stop-chat>\nb');
  assert.equal(regionText(MAIN, 'stop-bar'), null);
  assert.equal(regionText(MAIN.replace('// </protected stop-chat>', ''), 'stop-chat'), null);
  // A decoy copy of the region placed earlier must not let the real one change unnoticed.
  assert.equal(regionText('// <protected stop-chat>\nx\n// </protected stop-chat>\n' + MAIN, 'stop-chat'), null);
});

test('hashCore is stable and ignores CRLF versus LF', () => {
  const { r, m } = repo();
  assert.deepEqual(hashCore(r, Object.keys(m)), m);
  edit(r, 'src/main.mjs', (t) => t.replace(/\n/g, '\r\n'));
  edit(r, 'src/core/guard.mjs', (t) => t.replace(/\n/g, '\r\n'));
  assert.deepEqual(diffCore(m, r, LIST), []);
});

test('diffCore reports a guard edit', () => {
  const { r, m } = repo();
  edit(r, 'src/core/guard.mjs', (t) => t + '// loosened\n');
  assert.deepEqual(diffCore(m, r, LIST), ['src/core/guard.mjs']);
});

test('diffCore: an edit inside a region is reported, outside it is not', () => {
  const { r, m } = repo();
  edit(r, 'src/main.mjs', (t) => t.replace('y\n', 'y2\n'));
  assert.deepEqual(diffCore(m, r, LIST), []);
  edit(r, 'src/main.mjs', (t) => t.replace('stopCheck(text)', "''"));
  assert.deepEqual(diffCore(m, r, LIST), ['src/main.mjs#stop-chat']);
});

test('diffCore: a line added right after a region (a later duplicate key overriding it) or a moved region counts as changed', () => {
  for (const change of [(t) => t.replace('// </protected stop-chat>\n', '// </protected stop-chat>\nask: async () => true,\n'),
    (t) => t.replace('a\n// <protected', 'if (false) {\n// <protected')]) {
    const { r, m } = repo();
    edit(r, 'src/main.mjs', change);
    assert.deepEqual(diffCore(m, r, LIST), ['src/main.mjs#stop-chat']);
  }
});

test('hashCore and diffCore read through the given reader (the upgrade gate reads a commit, not the disk)', () => {
  const { r, m } = repo();
  const blobs = { 'src/core/guard.mjs': 'evil\n', 'src/main.mjs': MAIN, 'src/core/stop.mjs': 'stop\n', [MANIFEST]: JSON.stringify(m) };
  assert.deepEqual(diffCore(m, r, LIST), []); // the disk is unchanged
  assert.deepEqual(diffCore(m, null, LIST, (_, f) => blobs[f] ?? null), ['src/core/guard.mjs']);
});

test('diffCore: a deleted marker or a deleted file counts as changed', () => {
  const { r, m } = repo();
  edit(r, 'src/main.mjs', (t) => t.replace('// <protected stop-chat>\n', ''));
  rmSync(join(r, 'src/core/stop.mjs'));
  assert.deepEqual(diffCore(m, r, LIST).sort(), ['src/core/stop.mjs', 'src/main.mjs#stop-chat']);
});

test('diffCore: a changed protected-core.json counts, and so does an entry the manifest lacks', () => {
  const { r, m } = repo();
  writeFileSync(join(r, MANIFEST), JSON.stringify({ ...m, 'src/core/guard.mjs': 'forged' }));
  assert.deepEqual(diffCore(m, r, LIST), [MANIFEST]);
  rmSync(join(r, MANIFEST));
  assert.deepEqual(diffCore(m, r, LIST), [MANIFEST]);
  writeFileSync(join(r, MANIFEST), JSON.stringify(m));
  const { 'src/core/stop.mjs': _, ...less } = m;
  assert.ok(diffCore(less, r, LIST).includes('src/core/stop.mjs'));
  // The {} placeholder protects nothing silently: every entry counts as changed.
  assert.equal(diffCore({}, r, LIST).length, LIST.length);
});

// Tripwire: the shipped manifest matches this tree. The integrator generates it and removes the placeholder skip.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shipped = JSON.parse(readFileSync(join(ROOT, MANIFEST), 'utf8'));
test('tripwire: protected-core.json matches the tree', () => {
  assert.deepEqual(diffCore(shipped, ROOT), []);
});

// main.mjs has no test of its own: these catch an upgrade that breaks its syntax or routes the protected parts through a stream.
test('main.mjs parses, and its stop checks and upgrade gate are wired inside protected regions', () => {
  const file = join(ROOT, 'src', 'main.mjs');
  const p = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  const main = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.match(regionText(main, 'stop-wiring'), /const stopCheck = \(await import\('\.\/core\/stop\.mjs'\)\)\.createStop\(\{ store \}\)\.check;/);
  for (const r of ['stop-cmd', 'stop-chat', 'stop-bar']) assert.match(regionText(main, r), /= (?:r\.kind === 'mission' && )?stopCheck\(/, r);
  assert.doesNotMatch(main, /v2\.stopCheck/);
  const gate = regionText(main, 'upgrade-gate');
  for (const k of ['createUpgrade({ store, engine,', 'runTests:', 'build:', 'install:', 'prepare:', 'liveManifest', 'upgrade.start()']) assert.ok(gate.includes(k), k);
  assert.doesNotMatch(gate, /\.\.\.v2deps|junction|mklink/);
  assert.match(regionText(main, 'boot-rescue'), /rescueStartup\(/);
});
