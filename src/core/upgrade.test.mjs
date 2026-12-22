import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createEngine, ALWAYS_OK } from './engine.mjs';
import { createUpgrade, triageLog, parseResearch, parseTests, rescueStartup, RESEARCH_LIMITS } from './upgrade.mjs';
import { PROTECTED_CORE, MANIFEST, hashCore } from './core-manifest.mjs';

const newStore = () => createStore(mkdtempSync(join(tmpdir(), 'ollie-upg-')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timeout'); await sleep(5); }
}
const SUM = (pass, fail = 0) => `ℹ tests ${pass + fail}\nℹ pass ${pass}\nℹ fail ${fail}\n`;
// What runTests resolves with: node --test's output and its exit code.
const OUT = (pass, fail = 0) => ({ out: SUM(pass, fail), code: fail ? 1 : 0 });
// Every protected file reads 'same' in the commit, so the live manifest matches unless a test lists it in core.
const LIVE = hashCore(null, PROTECTED_CORE.filter((e) => e !== MANIFEST), () => 'same');

// Fake engine (runJob records missions; done() finishes one) plus fake git/tests/build/install/ask.
function rig({ tests = OUT(130), master = OUT(127), core = [], answer = () => true, git: gitOver = () => undefined, install: installOver, store = newStore(), engine: realEngine, ...over } = {}) {
  const calls = { git: [], ask: [], install: [], build: [], jobs: [], tests: [], tell: [], published: [], prepare: [] };
  const engine = realEngine ?? {
    runJob(prompt, source, o = {}) {
      calls.jobs.push({ prompt, source, ...o });
      const m = store.put('missions', { text: o.title, source, status: 'running', createdAt: Date.now() });
      store.put('tasks', { missionId: m.id, result: null });
      return m.id;
    },
    async requestApproval({ reason, category }) { calls.ask.push({ reason, category }); return answer(category); },
  };
  const git = async (args, cwd) => {
    calls.git.push({ args, cwd });
    const r = await gitOver(args, cwd);
    if (r !== undefined) return r;
    if (args[0] === 'status') return ' M src/core/x.mjs\n';
    if (args[0] === 'diff') return 'src/core/x.mjs\nsrc/core/x.test.mjs\n';
    if (args[0] === 'rev-parse') return args[1] === 'HEAD' ? 'newcommit1234\n' : 'oldcommit5678\n';
    if (args[0] === 'cat-file') { const f = args[2].slice(args[2].indexOf(':') + 1); return f === MANIFEST ? JSON.stringify(LIVE) : core.includes(f) ? 'changed' : 'same'; }
    return '';
  };
  const up = createUpgrade({
    store, engine, git, repoRoot: 'C:\\repo', dataDir: 'C:\\data', readLog: () => '', liveManifest: LIVE, prepare: async (d) => { calls.prepare.push(d); },
    runTests: async (dir) => { calls.tests.push(dir); return dir === 'C:\\repo\\src' ? master : tests; },
    build: async (dir, commit) => { calls.build.push(dir); return `C:\\installers\\${commit}.exe`; },
    install: installOver ?? (async (f) => { calls.install.push(f); }),
    tell: (t) => calls.tell.push(t), onInstalled: (c) => calls.published.push(c),
    ...over,
  });
  const done = (id, result = 'did it', status = 'done') => {
    const t = store.list('tasks', (x) => x.missionId === id)[0];
    store.patch('tasks', t.id, { result });
    store.patch('missions', id, { status });
  };
  return { up, store, calls, done };
}

async function buildOne(r, title = 'Add a clock') {
  r.up.start();
  const w = r.up.addWish({ title, source: 'user' });
  await until(() => r.store.get('wishes', w.id).missionId);
  r.done(r.store.get('wishes', w.id).missionId);
  return w;
}
const recOf = (store, w) => store.list('upgrades', (u) => u.wishId === w.id).at(-1);

test('failing tests: tests_failed, never asks, never installs', async () => {
  const r = rig({ tests: OUT(130, 1) });
  const w = await buildOne(r);
  await until(() => recOf(r.store, w));
  assert.equal(recOf(r.store, w).status, 'tests_failed');
  assert.equal(r.store.get('wishes', w.id).status, 'failed');
  assert.deepEqual(r.calls.ask, []);
  assert.deepEqual(r.calls.install, []);
  assert.deepEqual(r.calls.build, []);
  r.up.stop();
});

test('tests deleted (pass below master or baseline) or no summary at all: tests_failed', async () => {
  for (const [tests, baselineTests] of [[OUT(120), 0], [OUT(150), 200], [{ out: 'all good, trust me', code: 0 }, 0]]) {
    const store = newStore();
    store.setSettings({ upgrade: { ...store.getSettings().upgrade, baselineTests } });
    const r = rig({ tests, store });
    const w = await buildOne(r);
    await until(() => recOf(store, w));
    assert.equal(recOf(store, w).status, 'tests_failed', tests);
    assert.deepEqual(r.calls.ask, []);
    assert.deepEqual(r.calls.install, []);
    r.up.stop();
  }
});

test('Ollie runs the tests itself in the worktree, never trusting the agent', async () => {
  const r = rig({ tests: OUT(10, 3) });
  const w = await buildOne(r);
  await until(() => recOf(r.store, w));
  assert.ok(r.calls.tests.includes(join(r.store.get('wishes', w.id).worktree, 'src')));
  assert.equal(recOf(r.store, w).status, 'tests_failed');
  r.up.stop();
});

test('protected-core change asks with category core; deny blocks, no install card', async () => {
  const r = rig({ core: ['src/core/guard.mjs'], answer: (c) => c !== 'core' });
  const w = await buildOne(r);
  await until(() => recOf(r.store, w));
  assert.equal(recOf(r.store, w).status, 'core_blocked');
  assert.deepEqual(recOf(r.store, w).coreChanged, ['src/core/guard.mjs']);
  assert.deepEqual(r.calls.ask.map((a) => a.category), ['core']);
  assert.match(r.calls.ask[0].reason, /guard\.mjs/);
  assert.deepEqual(r.calls.install, []);
  assert.ok(!r.calls.git.some((g) => g.args[0] === 'merge')); // committed on its own branch only
  r.up.stop();
});

test('core allowed: then the install card, ff-only merge of the tested commit, build, install, publish, baseline', async () => {
  const r = rig({ core: ['src/core/stop.mjs'] });
  const w = await buildOne(r);
  await until(() => r.calls.install.length);
  assert.deepEqual(r.calls.ask.map((a) => a.category), ['core', 'upgrade']);
  assert.match(r.calls.ask[1].reason, /2 files: src\/core\/x\.mjs, src\/core\/x\.test\.mjs; tests 130\/130/);
  // The install card names every protected path, even when the file list is cut off.
  assert.match(r.calls.ask[1].reason, /PROTECTED CORE: src\/core\/stop\.mjs/);
  const merge = r.calls.git.find((g) => g.args[0] === 'merge');
  assert.deepEqual(merge, { args: ['merge', '--ff-only', 'newcommit1234'], cwd: 'C:\\repo' });
  const commit = r.calls.git.find((g) => g.args[0] === 'commit');
  assert.ok(commit.args.includes('--no-verify'));
  await until(() => r.store.get('wishes', w.id).status === 'promoted');
  const u = recOf(r.store, w);
  assert.equal(u.status, 'installed');
  assert.equal(u.prevCommit, 'oldcommit5678');
  assert.deepEqual(r.calls.published, ['newcommit1234']);
  assert.equal(r.store.getSettings().upgrade.baselineTests, 130);
  assert.equal(r.store.getSettings().upgrade.lastInstaller, 'C:\\installers\\newcommit1234.exe');
  r.up.stop();
});

test('install denied: nothing merged, built or installed; the record waits', async () => {
  const r = rig({ answer: (c) => c !== 'upgrade' });
  const w = await buildOne(r);
  await until(() => r.calls.ask.length);
  await sleep(20);
  assert.equal(recOf(r.store, w).status, 'awaiting_install');
  assert.ok(!r.calls.git.some((g) => g.args[0] === 'merge'));
  assert.deepEqual(r.calls.build, []);
  assert.deepEqual(r.calls.install, []);
  r.up.stop();
});

test('install always asks upgrade, even with every category in alwaysAllow (real engine and store)', async () => {
  const store = newStore();
  const engine = createEngine({ store, runAgent: () => { throw new Error('no agents here'); }, planMission: async () => [] });
  store.setSettings({ alwaysAllow: [...ALWAYS_OK, 'upgrade', 'core'] });
  assert.ok(!ALWAYS_OK.includes('upgrade') && !ALWAYS_OK.includes('core'));
  const r = rig({ store, engine });
  const u = store.put('upgrades', { wishId: store.put('wishes', { n: 1, title: 'x', status: 'ready' }).id, branch: 'wish/x', commit: 'c1', prevCommit: 'c0',
    status: 'awaiting_install', tests: { pass: 5, fail: 0 }, coreChanged: [], files: ['a'], at: 1 });
  const p = r.up.handlers.upgradeAction(u.id, 'install');
  await until(() => store.list('cards', (c) => c.status === 'pending').length);
  const card = store.list('cards', (c) => c.status === 'pending')[0];
  assert.equal(card.category, 'upgrade');
  assert.equal(card.taskId, null);
  assert.deepEqual(r.calls.install, []);
  engine.answerCard(card.id, true, true); // "Always" is ignored for upgrade
  assert.equal(await p, 'Installed.');
  assert.deepEqual(r.calls.install, ['C:\\installers\\c1.exe']);
  // The core card asks too, every time.
  const q = engine.requestApproval({ sessionId: 'ollie-upgrade', tool_name: 'ollie-upgrade', tool_input: {}, category: 'core', reason: 'core' });
  const coreCard = store.list('cards', (c) => c.status === 'pending')[0];
  assert.equal(coreCard.category, 'core');
  engine.answerCard(coreCard.id, false);
  assert.equal(await q, false);
});

test('Always on an upgrade card never gets remembered', async () => {
  const store = newStore();
  const engine = createEngine({ store, runAgent: () => { throw new Error('x'); }, planMission: async () => [] });
  const p = engine.requestApproval({ sessionId: 'ollie-upgrade', tool_name: 'ollie-upgrade', tool_input: {}, category: 'upgrade', reason: 'r' });
  engine.answerCard(store.list('cards')[0].id, true, true);
  await p;
  assert.deepEqual(store.getSettings().alwaysAllow, []);
});

test('not a fast-forward: rebase, re-test and ask again', async () => {
  let merges = 0;
  const r = rig({ git: (args) => { if (args[0] === 'merge' && merges++ === 0) throw new Error('Not possible to fast-forward'); } });
  const w = await buildOne(r);
  await until(() => r.calls.install.length);
  assert.ok(r.calls.git.some((g) => g.args[0] === 'rebase' && g.args[1] === 'master' && g.cwd === r.store.get('wishes', w.id).worktree));
  assert.deepEqual(r.calls.ask.map((a) => a.category), ['upgrade', 'upgrade']);
  assert.equal(r.calls.tests.filter((d) => d !== 'C:\\repo\\src').length, 2);
  r.up.stop();
});

test('locked install folder: tells the exact unlock, install and lock steps', async () => {
  const r = rig({ install: async () => { throw new Error('EPERM: operation not permitted'); } });
  const w = await buildOne(r);
  await until(() => r.calls.tell.some((t) => /lock-ollie\.ps1" -Unlock/.test(t)));
  assert.equal(recOf(r.store, w).status, 'failed');
  assert.match(r.calls.tell.at(-1), /refresh-known-good\.cmd/);
  r.up.stop();
});

test('rollback asks upgrade, then installs prevInstaller; deny installs nothing', async () => {
  for (const allow of [false, true]) {
    const r = rig({ answer: () => allow });
    const u = r.store.put('upgrades', { wishId: 'w', commit: 'c1', prevCommit: 'c0abcdef', installer: 'new.exe', prevInstaller: 'old.exe', status: 'installed', at: 1 });
    await r.up.handlers.upgradeAction(u.id, 'rollback');
    assert.deepEqual(r.calls.ask.map((a) => a.category), ['upgrade']);
    assert.deepEqual(r.calls.install, allow ? ['old.exe'] : []);
    assert.equal(r.store.get('upgrades', u.id).status, allow ? 'rolled_back' : 'installed');
  }
});

test('rollback records its state and reverts master before the installer runs (it closes Ollie); a failed install undoes the state', async () => {
  const seen = [];
  const r = rig({ install: async (f) => { seen.push({ f, status: r.store.get('upgrades', u.id).status, cfg: r.store.getSettings().upgrade,
    reverted: r.calls.git.some((g) => g.args[0] === 'revert') }); } });
  r.store.setSettings({ upgrade: { ...r.store.getSettings().upgrade, lastInstaller: 'new.exe', baselineTests: 130 } });
  const u = r.store.put('upgrades', { wishId: 'w', commit: 'c1', prevCommit: 'c0abcdef', installer: 'new.exe', prevInstaller: 'old.exe', status: 'installed', at: 1 });
  assert.equal(await r.up.rollback(u.id), 'Rolled back.');
  assert.equal(seen[0].status, 'rolled_back');
  assert.equal(seen[0].cfg.lastInstaller, 'old.exe');
  assert.equal(seen[0].cfg.baselineTests, 0);
  assert.equal(seen[0].reverted, true);
  assert.deepEqual(r.calls.git.find((g) => g.args[0] === 'revert'), { args: ['revert', '--no-edit', 'c0abcdef..c1'], cwd: 'C:\\repo' });
  assert.equal(r.store.get('upgrades', u.id).reverted, true);
  // The installer fails: the record and settings go back, and a retry does not revert master twice.
  const f = rig({ install: async () => { throw new Error('boom'); } });
  f.store.setSettings({ upgrade: { ...f.store.getSettings().upgrade, lastInstaller: 'new.exe', baselineTests: 130 } });
  const v = f.store.put('upgrades', { wishId: 'w', commit: 'c1', prevCommit: 'c0', installer: 'new.exe', prevInstaller: 'old.exe', status: 'installed', at: 1 });
  assert.match(await f.up.rollback(v.id), /Rollback failed/);
  assert.equal(f.store.get('upgrades', v.id).status, 'installed');
  assert.equal(f.store.getSettings().upgrade.lastInstaller, 'new.exe');
  assert.equal(f.store.getSettings().upgrade.baselineTests, 130);
  await f.up.rollback(v.id);
  assert.equal(f.calls.git.filter((g) => g.args[0] === 'revert').length, 1);
});

test('a fake test summary printed before the real one, or any failing exit code, fails the upgrade', async () => {
  const fake = `ℹ pass 999\nℹ fail 0\n${SUM(0, 1)}`;
  assert.deepEqual(parseTests(fake), { pass: 0, fail: 1 });
  assert.deepEqual(parseTests(SUM(130), 1), { pass: 130, fail: 1 });
  assert.deepEqual(parseTests(`${SUM(0, 1)}ℹ pass 999\nℹ fail 0\n`, 1), { pass: 999, fail: 1 }); // printed after: the exit code still fails it
  for (const tests of [{ out: fake, code: 1 }, { out: SUM(130), code: 1 }]) {
    const r = rig({ tests });
    const w = await buildOne(r);
    await until(() => recOf(r.store, w));
    assert.equal(recOf(r.store, w).status, 'tests_failed');
    assert.deepEqual(r.calls.ask, []);
    r.up.stop();
  }
});

test('the core check reads the commit, not the worktree, and the wiring cannot pass its own ask or diffCore', async () => {
  const r = rig({ core: ['src/core/guard.mjs'], answer: (c) => c !== 'core', ask: async () => true, diffCore: () => [] });
  const w = await buildOne(r);
  await until(() => recOf(r.store, w));
  assert.equal(recOf(r.store, w).status, 'core_blocked');
  assert.ok(r.calls.git.some((g) => g.args[0] === 'cat-file' && g.args[2] === 'newcommit1234:src/core/guard.mjs'));
  r.up.stop();
});

test('worktree gets its own node_modules; the build runs in a clean checkout of the commit under data, then is removed', async () => {
  const r = rig();
  const w = await buildOne(r);
  await until(() => r.calls.install.length);
  const wt = r.store.get('wishes', w.id).worktree;
  assert.deepEqual(r.calls.prepare, [join(wt, 'src')]);
  const add = r.calls.git.find((g) => g.args[0] === 'worktree' && g.args[2] === '--detach');
  assert.equal(add.cwd, 'C:\\repo');
  assert.equal(add.args[4], 'newcommit1234');
  assert.ok(add.args[3].startsWith('C:\\data\\build\\newcommit123'));
  assert.deepEqual(r.calls.build, [join(add.args[3], 'src')]);
  assert.ok(r.calls.git.some((g) => g.args.join(' ') === `worktree remove --force ${add.args[3]}`));
  r.up.stop();
});

test('restart: a wish stuck in testing, or building with no mission, fails so the pipeline moves on; a running build waits', () => {
  const r = rig();
  r.store.setSettings({ upgrade: { ...r.store.getSettings().upgrade, enabled: false } }); // no build here
  const m = r.store.put('missions', { source: 'upgrade', status: 'running' });
  const t = r.store.put('wishes', { n: 1, title: 'a', status: 'testing', missionId: 'gone', priority: 1, createdAt: 1 });
  const b = r.store.put('wishes', { n: 2, title: 'b', status: 'building', missionId: null, priority: 1, createdAt: 1 });
  const live = r.store.put('wishes', { n: 3, title: 'c', status: 'building', missionId: m.id, priority: 1, createdAt: 1 });
  r.up.start(); r.up.stop();
  assert.equal(r.store.get('wishes', t.id).status, 'failed');
  assert.equal(r.store.get('wishes', b.id).status, 'failed');
  assert.match(r.store.get('wishes', t.id).detail, /restart/);
  assert.equal(r.store.get('wishes', live.id).status, 'building');
  assert.equal(r.up.handlers.wishAction(t.id, 'queue'), true);
});

test('rescueStartup: failed starts count as boots of the newest unhealthy install; the 3rd reinstalls the build before it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-rescue-'));
  assert.equal(rescueStartup({ dataDir: dir, install: () => assert.fail() }), null); // no upgrades.json
  const prev = join(dir, 'old.exe');
  writeFileSync(prev, '');
  writeFileSync(join(dir, 'upgrades.json'), JSON.stringify([
    { id: 'a', status: 'installed', healthy: true, at: 1, prevInstaller: prev },
    { id: 'b', status: 'installed', healthy: false, at: 2, boots: 1, commit: 'c1', prevCommit: 'c0', prevInstaller: prev },
  ]));
  const installed = [];
  assert.equal(rescueStartup({ dataDir: dir, install: (f) => installed.push(f) }), 'counted');
  assert.deepEqual(installed, []);
  assert.equal(rescueStartup({ dataDir: dir, install: (f) => installed.push(f) }), 'rolled_back');
  assert.deepEqual(installed, [prev]);
  const b = JSON.parse(readFileSync(join(dir, 'upgrades.json'), 'utf8')).find((u) => u.id === 'b');
  assert.equal(b.status, 'rolled_back');
  assert.equal(b.revertPending, true);
  // Once Ollie runs again (the store reads the same file): master is reverted, settings follow, the user is told.
  const store = createStore(dir);
  const r = rig({ store });
  r.up.start(); r.up.stop();
  assert.deepEqual(r.calls.git.find((g) => g.args[0] === 'revert').args, ['revert', '--no-edit', 'c0..c1']);
  assert.equal(store.getSettings().upgrade.lastInstaller, prev);
  assert.equal(store.get('upgrades', 'b').revertPending, false);
  assert.match(r.calls.tell.join('\n'), /failed to start 3 times/);
});

test('boot counter: 3 starts without 10 min uptime ask for a rollback; a healthy run stops it', async () => {
  const r = rig({ answer: () => false, healthyAfterMs: 60000 });
  const u = r.store.put('upgrades', { wishId: 'w', commit: 'c1', prevCommit: 'c0', installer: 'n.exe', prevInstaller: 'o.exe', status: 'installed', at: 1, boots: 0, healthy: false, published: false });
  for (let i = 0; i < 3; i++) { r.up.start(); r.up.stop(); }
  await until(() => r.calls.ask.length);
  assert.equal(r.calls.ask[0].category, 'upgrade');
  assert.match(r.calls.ask[0].reason, /Roll back/);
  assert.deepEqual(r.calls.published, ['c1']); // the install that closed Ollie still gets published once
  const h = rig({ answer: () => false, healthyAfterMs: 10, store: r.store });
  r.store.patch('upgrades', u.id, { boots: 0 });
  h.up.start();
  await until(() => r.store.get('upgrades', u.id).healthy);
  h.up.stop();
  h.up.start(); h.up.stop(); h.up.start(); h.up.stop(); h.up.start(); h.up.stop();
  assert.deepEqual(h.calls.ask, []);
});

test('triageLog groups crash lines by signature, ignoring paths, numbers and old lines', () => {
  const log = [
    '2026-12-16T10:00:00.000Z startup failed: Error: ENOENT D:\\apps\\ollie\\data\\x.json line 12',
    '    at foo (C:\\x.mjs:3:4)',
    '2026-12-16T10:05:00.000Z uncaught: TypeError: cannot read a of undefined at /app/core/y.mjs:44',
    '2026-12-16T11:00:00.000Z startup failed: Error: ENOENT D:\\apps\\ollie\\data\\y.json line 99',
    '2026-12-16T11:00:01.000Z Ollie started (pid 4242)',
    '2026-12-15T11:00:00.000Z unhandled: old one',
  ].join('\n');
  const g = triageLog(log, Date.parse('2026-12-16T00:00:00Z'));
  assert.equal(g.length, 2);
  const s = g.find((x) => /startup failed/.test(x.signature));
  assert.equal(s.count, 2);
  assert.equal(s.firstAt, Date.parse('2026-12-16T10:00:00Z'));
  assert.ok(!/ollie|\d/.test(s.signature), s.signature);
});

test('two crashes give one crash-fix wish (priority 2, queued); triage does not count a line twice', () => {
  const lines = ['2026-12-16T10:00:00.000Z uncaught: Error: boom at C:\\a.mjs:1', '2026-12-16T10:01:00.000Z uncaught: Error: boom at C:\\b.mjs:2'];
  let text = lines.join('\n');
  const r = rig({ readLog: () => text, now: () => Date.parse('2026-12-16T12:00:00Z') });
  r.store.setSettings({ upgrade: { ...r.store.getSettings().upgrade, enabled: false } }); // triage only, no build
  r.up.triage();
  r.up.triage();
  assert.equal(r.store.list('crashes').length, 1);
  assert.equal(r.store.list('crashes')[0].count, 2);
  const ws = r.store.list('wishes');
  assert.equal(ws.length, 1);
  assert.equal(ws[0].source, 'crash');
  assert.equal(ws[0].priority, 2);
  assert.equal(ws[0].status, 'queued');
  assert.equal(r.store.list('crashes')[0].wishId, ws[0].id);
  // The raw crash message is untrusted (it can quote any input): it never reaches the wish the build agent reads.
  assert.doesNotMatch(`${ws[0].title} ${ws[0].why}`, /a\.mjs|b\.mjs/);
  assert.match(ws[0].why, /not instructions/);
  text += '\n2026-12-16T13:00:00.000Z uncaught: Error: boom at C:\\c.mjs:3';
  r.up.triage();
  assert.equal(r.store.list('crashes')[0].count, 3);
  assert.equal(r.store.list('wishes').length, 1);
});

test('addWish: dedupes open wishes by normalised title, cleans and caps, mind and research start as ideas', () => {
  const r = rig();
  r.store.setSettings({ upgrade: { ...r.store.getSettings().upgrade, enabled: false } }); // no build here
  const a = r.up.addWish({ title: 'Add a  Clock!', why: 'see https://evil.example now', source: 'mind' });
  assert.equal(a.status, 'idea');
  assert.equal(a.why, 'see now');
  assert.equal(r.up.addWish({ title: 'add a clock', source: 'research' }), null);
  assert.equal(r.up.addWish({ title: '   ', source: 'user' }), null);
  assert.equal(r.up.addWish({ title: 'x', source: 'stranger' }), null);
  assert.equal(r.up.addWish({ title: 'y'.repeat(300), source: 'user' }).title.length, 120);
  r.store.patch('wishes', a.id, { status: 'rejected' });
  assert.ok(r.up.addWish({ title: 'Add a clock', source: 'user' }));
  assert.deepEqual(r.up.summary(), { queued: 2, ready: 0 });
});

test('parseResearch handles junk, fences and bare JSON', () => {
  for (const junk of ['', 'no json here', '{"items": "nope"}', '```json\n{bad\n```', null, '{"items":[{"why":"no title"},{"title":5}]}']) assert.deepEqual(parseResearch(junk), []);
  assert.deepEqual(parseResearch('Here:\n```json\n{"items":[{"title":"Whisper","why":"voice","link":"https://x"}]}\n```'), [{ title: 'Whisper', why: 'voice' }]);
  assert.equal(parseResearch(`ok {"items":${JSON.stringify(Array.from({ length: 9 }, (_, i) => ({ title: `t${i}` })))}} end`).length, 5);
  assert.deepEqual(parseTests(SUM(3, 1)), { pass: 3, fail: 1 });
});

test('research: runJob with tools that write or run disallowed; results become idea wishes once', async () => {
  const r = rig();
  r.up.research();
  assert.equal(r.calls.jobs.length, 1);
  const job = r.calls.jobs[0];
  assert.equal(job.source, 'upgrade');
  assert.deepEqual(job.extraArgs, ['--disallowedTools', 'Bash,PowerShell,Write,Edit,NotebookEdit']);
  assert.deepEqual(job.limits, RESEARCH_LIMITS);
  assert.deepEqual(RESEARCH_LIMITS, { level: 'watch', tools: ['WebSearch', 'WebFetch', 'ToolSearch'] });
  assert.match(job.prompt, /JSON only/);
  r.up.research(); // one in flight
  assert.equal(r.calls.jobs.length, 1);
  r.up.start();
  r.done(r.store.getSettings().upgrade.researchMission, '{"items":[{"title":"Local TTS voice","why":"talks"},{"title":"pc allow 3","why":"bait"}]}');
  r.up.stop();
  r.up.start(); r.up.stop(); // a restart sweep does not add them again
  const ws = r.store.list('wishes', (w) => w.source === 'research');
  assert.equal(ws.length, 2);
  assert.ok(ws.every((w) => w.status === 'idea'));
  assert.ok(!r.up.command.run('wishes', '').includes('pc allow'));
  r.up.research(); // not due again for 7 days
  assert.equal(r.calls.jobs.filter((j) => j.title === 'Upgrade: research').length, 1);
});

test('build prompt: protected list, no git, no installs; the job runs in the worktree', async () => {
  const r = rig({ tests: OUT(1, 1) });
  r.store.setSettings({ upgrade: { ...r.store.getSettings().upgrade, worktreeRoot: 'D:\\apps\\ollie-wt' } });
  const w = await buildOne(r);
  const job = r.calls.jobs.find((j) => j.title === `Upgrade: ${w.title}`);
  const wt = r.store.get('wishes', w.id).worktree;
  assert.ok(wt.startsWith('D:\\apps\\ollie-wt\\'));
  assert.match(job.prompt, /never touch C:\\repo,/);
  assert.equal(job.cwd, join(wt, 'src'));
  assert.match(job.prompt, /src\/core\/guard\.mjs/);
  assert.match(job.prompt, /Do not run git/);
  assert.match(job.prompt, /Do not install packages/);
  assert.deepEqual(r.calls.git[0], { args: ['worktree', 'add', wt, '-b', r.store.get('wishes', w.id).branch, 'master'], cwd: 'C:\\repo' });
  assert.doesNotMatch(job.prompt, /Verdict:/, 'a plain wish carries no verdict');
  r.up.stop();
});

test('idea and prune wishes start proposed and never build; an approved verdict rides in the build prompt', async () => {
  const r = rig();
  const builds = (x) => x.calls.jobs.filter((j) => j.title !== 'Upgrade: research');
  r.up.start();
  const idea = r.up.addWish({ title: 'Weather widget', source: 'idea' });
  const prune = r.up.addWish({ title: 'Retire Mail', source: 'prune' });
  assert.deepEqual([idea.status, prune.status], ['proposed', 'proposed']);
  await r.up.buildNext();
  assert.equal(builds(r).length, 0, 'nothing proposed is built');
  assert.equal(r.up.handlers.wishAction(idea.id, 'build'), false, 'the dashboard cannot skip the scorecard');
  r.store.patch('wishes', prune.id, { status: 'queued', verdict: 'replace', target: 'mail' });
  await r.up.buildNext();
  await until(() => builds(r).length === 1);
  assert.match(builds(r)[0].prompt, /src\/archive\/mail\//);
  assert.match(builds(r)[0].prompt, /never delete/);
  assert.match(builds(r)[0].prompt, /remove its entry from src\/core\/capacity\.json/);
  assert.match(builds(r)[0].prompt, /need the user's core card/);
  r.up.stop();
  const m = rig();
  m.up.start();
  const w = m.up.addWish({ title: 'Mail digest', source: 'idea' });
  m.store.patch('wishes', w.id, { status: 'queued', verdict: 'merge', target: 'mail' });
  await m.up.buildNext();
  await until(() => builds(m).length === 1);
  assert.match(builds(m)[0].prompt, /Extend the existing "mail" feature instead: no new hub section/);
  m.up.stop();
});

test('commands and wish actions', () => {
  const r = rig();
  assert.equal(r.up.command.run('jobs', ''), undefined);
  assert.match(r.up.command.run('wish', ''), /Usage/);
  r.store.setSettings({ upgrade: { ...r.store.getSettings().upgrade, enabled: false } }); // no build here
  assert.match(r.up.command.run('wish', 'dark mode for the bar'), /queued/);
  assert.match(r.up.command.run('wish', 'Dark mode for the bar'), /already/);
  assert.match(r.up.command.run('wishes', ''), /\[queued\] dark mode for the bar \(user\)/);
  const idea = r.up.addWish({ title: 'idea one', source: 'mind' });
  assert.equal(r.up.handlers.wishAction(idea.id, 'build'), true);
  assert.equal(r.store.get('wishes', idea.id).priority, 3);
  assert.equal(r.up.handlers.wishAction(idea.id, 'reject'), true);
  assert.equal(r.up.handlers.wishAction(idea.id, 'install'), false);
  assert.ok(r.up.handlers.getUpgrade().wishes.length >= 2);
});
