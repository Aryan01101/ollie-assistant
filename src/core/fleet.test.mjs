import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { makeBundle, readBundle, checkPortable, startHub, createFleet, createFollower, shippable, seqOf } from './fleet.mjs';
import { newKeyPair, sign } from './sign.mjs';
import { createStore } from './store.mjs';
import { PAGES } from '../ui/dashboard/pages.mjs';
const fleetHtml = (f) => PAGES.fleet({ fleet: f }) + PAGES.distribution({ fleet: f });

const tmp = () => mkdtempSync(join(tmpdir(), 'fleet-'));
const raw = (json) => gzipSync(JSON.stringify(json));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const OK_TEST = "import { test } from 'node:test'; test('ok', () => {});\n";

// Exact path, no client-side normalisation (fetch would turn /fleet/../x into /x).
const http = (port, method, path, { token, body } = {}) => new Promise((ok, fail) => {
  const req = request({ host: '127.0.0.1', port, method, path, headers: token ? { authorization: `Bearer ${token}` } : {} }, (res) => {
    let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => ok({ status: res.statusCode, body: b }));
  });
  req.on('error', (e) => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? ok({ status: 413 }) : fail(e)));
  req.end(body);
});

// A hub with one real store and a fake git that serves the given files under src/.
async function hubWith(files, store = createStore(tmp())) {
  let key = null;
  store.setSettings({ fleet: { ...store.getSettings().fleet, port: 0 } });
  const git = async (args) => {
    if (args[0] === 'ls-tree') return Object.keys(files).map((p) => `src/${p}`).join('\n');
    if (args[0] === 'rev-parse') return 'abcdef1234567\n';
    return Buffer.from(files[args[1].split(':src/')[1]]);
  };
  const fleet = createFleet({ store, git, loadKey: () => key, saveKey: (k) => { key = k; }, host: '127.0.0.1', ips: () => ['127.0.0.1'] });
  const { token } = await fleet.handlers.fleetAction('enable');
  const port = Number(fleet.handlers.getFleet().url[0].split(':').pop());
  return { fleet, store, token, port, key: () => key, hubUrl: `http://127.0.0.1:${port}` };
}
const follower = (h, root, extra = {}) => createFollower({ hubUrl: h.hubUrl, hubKey: h.key().publicKey, token: h.token, root, name: 'mac',
  platform: 'darwin', runChecks: async () => ({ ok: true, summary: 'ℹ pass 1' }), ...extra });

// ---- bundles ----

test('makeBundle refuses secrets and paths outside SHARED', () => {
  for (const p of ['core/fleet-key.bin', 'core/hub.pem', 'core/token.json', 'ui/mail-token.txt', 'data/settings.json', 'core/data/x.json',
    'node_modules/a/index.js', 'dist/Ollie.exe', 'scripts/watchdog.cmd', 'core/../data/settings.json', 'core\\guard.mjs', '/etc/passwd', 'C:/x.mjs']) {
    assert.throws(() => makeBundle({ [p]: 'x' }, 'v1'), /refused/, p);
  }
  assert.throws(() => makeBundle({ 'core/a.mjs': 'x' }, '../v1'), /bad version/);
  const b = readBundle(makeBundle({ 'core/a.mjs': 'a', 'main.mjs': 'm', 'package.json': '{}' }, 'abc1234-7'));
  assert.equal(b.version, 'abc1234-7');
  assert.equal(String(b.files['core/a.mjs']), 'a');
});

test('readBundle rejects traversal, absolute paths, drive letters, backslashes, data/ and non-SHARED paths', () => {
  for (const p of ['core/../../evil.mjs', '../evil.mjs', '/etc/passwd', 'C:/Windows/x.mjs', 'c:evil', 'core\\..\\x.mjs', 'core/./a.mjs',
    'core//a.mjs', 'data/settings.json', 'scripts/a.mjs', 'core/a.mjs:stream', 'core/key.pem', '__proto__']) {
    assert.throws(() => readBundle(raw({ version: 'v1', files: { [p]: 'eA==' } })), /bad path/, p);
  }
  assert.throws(() => readBundle(raw({ version: '../../x', files: {} })), /bad bundle/);
  assert.throws(() => readBundle(Buffer.from('not gzip')));
});

test('readBundle rejects more than 2000 files and more than 50 MB', () => {
  const many = Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`core/f${i}.mjs`, '']));
  assert.throws(() => readBundle(raw({ version: 'v1', files: many })), /too many/);
  const big = Buffer.alloc(26 * 2 ** 20).toString('base64');
  assert.throws(() => readBundle(raw({ version: 'v1', files: { 'core/a.bin2': big, 'core/b.bin2': big } })), /too big|ERR_BUFFER|exceeds|Cannot create/i);
});

test('shippable keeps the SHARED list exact', () => {
  assert.equal(shippable('core/guard.mjs'), true);
  assert.equal(shippable('follower.mjs'), true);
  assert.equal(shippable('main.mjs.bak'), false);
  assert.equal(shippable('Core/guard.mjs'), false);
});

// ---- portability ----

test('checkPortable flags Windows bits in shared files, passes WINDOWS_ONLY files and platform-guarded lines', () => {
  const w = checkPortable({
    'core/x.mjs': "const a = 1;\nconst p = 'C:\\\\projects\\\\x';\nexecFile('taskkill', []);\nconst q = process.platform === 'win32' ? 'C:\\\\y' : '/y';",
    'core/u.mjs': "const s = '\\\\\\\\server\\\\share';",
    'main.mjs': "const p = 'C:\\\\projects';", 'core/blocker.mjs': 'taskkill', 'bin/ollie-trash.cmd': '@powershell x',
    'core/x.test.mjs': "'C:\\\\projects'", 'ui/icon.png': 'C:\\',
  });
  assert.deepEqual(w.map((x) => `${x.file}:${x.line}`), ['core/x.mjs:2', 'core/x.mjs:3', 'core/u.mjs:1']);
  assert.ok(w.every((x) => x.why));
});

// ---- hub ----

test('hub: 401 without the right token on every route, 404 for traversal and unknown paths', async () => {
  const h = await hubWith({ 'core/a.mjs': 'a' });
  try {
    for (const p of ['/fleet/manifest', '/fleet/bundle', '/nope']) {
      assert.equal((await http(h.port, 'GET', p)).status, 401, p);
      assert.equal((await http(h.port, 'GET', p, { token: 'x'.repeat(64) })).status, 401, p);
    }
    for (const p of ['/fleet/../data/settings.json', '/data/settings.json', '/fleet/manifest/../../settings.json', '/fleet/bundle?f=../x', '/', '/core/guard.mjs']) {
      assert.equal((await http(h.port, 'GET', p, { token: h.token })).status, 404, p);
    }
    assert.equal((await http(h.port, 'GET', '/fleet/manifest', { token: h.token })).status, 404); // nothing published yet
    assert.equal((await http(h.port, 'POST', '/fleet/manifest', { token: h.token })).status, 404);
  } finally { h.fleet.stop(); }
});

test('hub: a report upserts one device; an oversized or bad report is refused', async () => {
  const h = await hubWith({ 'core/a.mjs': 'a' });
  try {
    const rep = (o) => http(h.port, 'POST', '/fleet/report', { token: h.token, body: JSON.stringify(o) });
    assert.equal((await rep({ name: 'mac', platform: 'darwin', version: 'v1', status: 'ok', detail: 'fine' })).status, 200);
    assert.equal((await rep({ name: 'mac', platform: 'darwin', version: 'v2', status: 'failed', detail: 'see https://evil.example x' })).status, 200);
    const d = h.store.list('devices');
    assert.equal(d.length, 1);
    assert.equal(d[0].version, 'v2');
    assert.equal(d[0].status, 'failed');
    assert.doesNotMatch(d[0].detail, /https/);
    assert.equal((await rep({ name: 'big', detail: 'x'.repeat(5000) })).status, 413);
    assert.equal((await rep({ name: '<script>' })).status, 400);
    assert.equal((await http(h.port, 'POST', '/fleet/report', { token: h.token, body: '{bad' })).status, 400);
    assert.equal(h.store.list('devices').length, 1);
  } finally { h.fleet.stop(); }
});

test('createFleet: token shown only by the action, key made once, hub off when disabled', async () => {
  const h = await hubWith({ 'core/a.mjs': 'a' });
  const f = h.fleet.handlers.getFleet();
  assert.equal(h.token.length, 64);
  assert.ok(!f.token.includes(h.token.slice(4)));
  assert.match(f.fingerprint, /^[0-9a-f]{4}-/);
  const k = h.key();
  const { token: t2 } = await h.fleet.handlers.fleetAction('rotateToken');
  assert.notEqual(t2, h.token);
  const port = Number(h.fleet.handlers.getFleet().url[0].split(':').pop()); // port 0 in tests: the restarted hub moved
  assert.equal((await http(port, 'GET', '/fleet/bundle', { token: h.token })).status, 401); // old token is dead
  assert.equal((await http(port, 'GET', '/fleet/bundle', { token: t2 })).status, 404);
  await h.fleet.handlers.fleetAction('disable');
  await h.fleet.handlers.fleetAction('enable');
  assert.equal(h.key(), k);
  await h.fleet.handlers.fleetAction('disable');
  assert.deepEqual(await h.fleet.publish('abcdef1'), { version: null });
  await assert.rejects(h.fleet.handlers.fleetAction('nope'));
});

test('publish ships only tracked SHARED files, never secrets, and rejects odd commits', async () => {
  const h = await hubWith({ 'core/a.mjs': 'a', 'core/x.test.mjs': OK_TEST, 'scripts/w.cmd': 'x', 'core/key.pem': 'k', 'data/settings.json': '{}' });
  try {
    await assert.rejects(h.fleet.publish('--output=x'), /bad commit/);
    const { version } = await h.fleet.publish('abcdef1234567');
    assert.match(version, /^abcdef1-\d+$/);
    const m = JSON.parse((await http(h.port, 'GET', '/fleet/manifest', { token: h.token })).body);
    assert.equal(m.version, version);
    const files = Object.keys(readBundle(Buffer.from(await (await fetch(`${h.hubUrl}/fleet/bundle`, { headers: { authorization: `Bearer ${h.token}` } })).arrayBuffer())).files);
    assert.deepEqual(files.sort(), ['core/a.mjs', 'core/x.test.mjs']);
    assert.equal(h.store.getSettings().fleet.lastCommit, 'abcdef1234567');
  } finally { h.fleet.stop(); }
});

// ---- follower (invariant: followers install only signed, checked code) ----

test('follower: a pass stages, switches current and reports ok; the same version is a no-op', async () => {
  const h = await hubWith({ 'core/a.mjs': 'export const a = 1;\n', 'core/x.test.mjs': OK_TEST });
  try {
    const { version } = await h.fleet.publish('abcdef1');
    const root = tmp();
    let checked = null;
    const f = follower(h, root, { runChecks: async (dir) => { checked = dir; return { ok: true, summary: 'ℹ pass 1' }; } });
    assert.equal(await f.poll(), 'ok');
    assert.ok(checked.endsWith(`${version}.tmp`));
    assert.equal(readFileSync(join(root, 'current'), 'utf8'), version);
    assert.equal(readFileSync(join(root, 'releases', version, 'core', 'a.mjs'), 'utf8'), 'export const a = 1;\n');
    assert.deepEqual(readdirSync(join(root, 'releases')), [version]);
    assert.equal(h.store.list('devices')[0].status, 'ok');
    let fetched = 0;
    const f2 = follower(h, root, { version, fetch: (u, o) => { fetched += u.includes('bundle'); return fetch(u, o); } });
    assert.equal(await f2.poll(), 'current');
    assert.equal(fetched, 0);
  } finally { h.fleet.stop(); }
});

test('follower: failing checks leave current unchanged and report failed', async () => {
  const h = await hubWith({ 'core/a.mjs': 'a' });
  try {
    await h.fleet.publish('abcdef1');
    const root = tmp();
    writeFileSync(join(root, 'current'), 'old-0');
    const f = follower(h, root, { version: 'old-0', runChecks: async () => ({ ok: false, summary: 'ℹ fail 3' }) });
    assert.equal(await f.poll(), 'failed');
    assert.equal(readFileSync(join(root, 'current'), 'utf8'), 'old-0');
    assert.deepEqual(readdirSync(join(root, 'releases')), []);
    const d = h.store.list('devices')[0];
    assert.equal(d.status, 'failed');
    assert.match(d.detail, /fail 3/);
  } finally { h.fleet.stop(); }
});

test('follower: a wrong key or a tampered bundle writes nothing and reports rejected', async () => {
  const h = await hubWith({ 'core/a.mjs': 'a' });
  try {
    await h.fleet.publish('abcdef1');
    let ran = false;
    const runChecks = async () => { ran = true; return { ok: true, summary: '' }; };
    // Wrong pinned key.
    const r1 = tmp();
    assert.equal(await follower(h, r1, { hubKey: newKeyPair().publicKey, runChecks }).poll(), 'rejected');
    // A flipped byte in the bundle (sha256 mismatch).
    const r2 = tmp();
    const flip = async (u, o) => {
      const res = await fetch(u, o);
      if (!u.endsWith('/bundle')) return res;
      const b = Buffer.from(await res.arrayBuffer()); b[b.length - 5] ^= 1;
      return new Response(b);
    };
    assert.equal(await follower(h, r2, { fetch: flip, runChecks }).poll(), 'rejected');
    // A matching sha256 but a forged signature (attacker controls the manifest too).
    const r3 = tmp();
    const evil = makeBundle({ 'core/a.mjs': 'evil' }, 'evil-1');
    const forge = async (u, o) => {
      if (u.endsWith('/manifest')) return new Response(JSON.stringify({ version: 'evil-1', sha256: sha(evil), sig: sign(evil, newKeyPair().privateKey) }));
      if (u.endsWith('/bundle')) return new Response(evil);
      return fetch(u, o);
    };
    assert.equal(await follower(h, r3, { fetch: forge, runChecks }).poll(), 'rejected');
    for (const r of [r1, r2, r3]) assert.deepEqual(readdirSync(r), [], 'nothing written');
    assert.equal(ran, false);
    assert.equal(h.store.list('devices')[0].status, 'rejected');
  } finally { h.fleet.stop(); }
});

test('follower: folder names come from the signed bundle, not the unsigned manifest', async () => {
  const h = await hubWith({ 'core/a.mjs': 'a' });
  try {
    const { version } = await h.fleet.publish('abcdef1');
    const root = tmp();
    const lie = async (u, o) => {
      const res = await fetch(u, o);
      if (!u.endsWith('/manifest')) return res;
      return new Response(JSON.stringify({ ...(await res.json()), version: '../../escape' }));
    };
    assert.equal(await follower(h, root, { fetch: lie }).poll(), 'ok');
    assert.equal(readFileSync(join(root, 'current'), 'utf8'), version);
    assert.equal(existsSync(join(root, '..', 'escape')), false);
  } finally { h.fleet.stop(); }
});

test('follower.mjs imports without Electron and runs --once against a hub, with real node --test checks', async () => {
  const h = await hubWith({ 'core/a.mjs': 'export const a = 1;\n', 'core/a.test.mjs': OK_TEST });
  try {
    const { version } = await h.fleet.publish('abcdef1');
    const dir = tmp();
    writeFileSync(join(dir, 'hub.pem'), h.key().publicKey);
    const m = await import('../follower.mjs');
    assert.equal(typeof m.main, 'function');
    assert.doesNotMatch(readFileSync(new URL('../follower.mjs', import.meta.url), 'utf8'), /from ['"]electron|require\(['"]electron/);
    const root = join(dir, 'root');
    const r = await m.main(['--hub', h.hubUrl, '--key', join(dir, 'hub.pem'), '--token', h.token, '--root', root, '--name', 'linux-box', '--once']);
    assert.equal(r, 'ok');
    assert.equal(readFileSync(join(root, 'current'), 'utf8'), version);
    const d = h.store.list('devices').find((x) => x.name === 'linux-box');
    assert.equal(d.status, 'ok');
    assert.match(d.detail, /pass 1/);
  } finally { h.fleet.stop(); }
});

test('fleet panel escapes device text', () => {
  const html = fleetHtml({ enabled: true, url: ['http://1.2.3.4:47800'], fingerprint: 'abcd-abcd-abcd-abcd', publicKey: 'PEM', token: 'abcd…', version: null,
    devices: [{ name: '<script>x</script>', platform: 'darwin', version: '<img>', status: 'ok', detail: '"><i onerror=1>', lastSeen: 1 }],
    portability: [{ file: 'core/<x>.mjs', line: 1, why: 'C:\\ path' }] });
  for (const bad of ['<script>', '<img>', 'core/<x>', '<i onerror']) assert.ok(!html.includes(bad), bad);
  assert.ok(html.includes('&#60;script&#62;'));
});

test('follower: a replayed older signed bundle is refused, so a security fix cannot be undone', async () => {
  const h = await hubWith({ 'core/a.mjs': 'old' });
  try {
    await h.fleet.publish('abcdef1');
    const auth = { headers: { authorization: `Bearer ${h.token}` } };
    const oldManifest = await (await fetch(`${h.hubUrl}/fleet/manifest`, auth)).text();
    const oldBundle = await (await fetch(`${h.hubUrl}/fleet/bundle`, auth)).arrayBuffer();
    const { version: newer } = await h.fleet.publish('abcdef1');
    const root = tmp();
    // The follower runs the newer release; someone replays the older, validly signed one.
    const replay = async (u, o) => (u.endsWith('/manifest') ? new Response(oldManifest) : u.endsWith('/bundle') ? new Response(oldBundle) : fetch(u, o));
    assert.equal(await follower(h, root, { version: newer, fetch: replay }).poll(), 'rejected');
    assert.deepEqual(readdirSync(root), []);
    assert.match(h.store.list('devices')[0].detail, /not newer/);
    assert.equal(seqOf('abc1234-12'), 12);
    assert.equal(seqOf(null), -1);
  } finally { h.fleet.stop(); }
});

test('fleet: an install published while start() republishes lastCommit wins', async () => {
  const store = createStore(tmp());
  const files = { 'core/a.mjs': 'a' };
  const git = async (args) => (args[0] === 'ls-tree' ? 'src/core/a.mjs' : Buffer.from(files[args[1].split(':src/')[1]]));
  const key = newKeyPair();
  const fleet = createFleet({ store, git, loadKey: () => key, saveKey: () => {}, host: '127.0.0.1', ips: () => ['127.0.0.1'] });
  store.setSettings({ fleet: { ...store.getSettings().fleet, enabled: true, token: 't', port: 0, lastCommit: 'aaaaaaa' } });
  try {
    const starting = fleet.start();
    await fleet.publish('bbbbbbb'); // upgrade.start() -> countBoot -> onInstalled, while the hub is still starting
    await starting;
    assert.match(fleet.handlers.getFleet().version, /^bbbbbbb-/);
    assert.equal(store.getSettings().fleet.lastCommit, 'bbbbbbb');
  } finally { fleet.stop(); }
});

test('a dot-only version is refused everywhere, even in a validly signed bundle (it would make the install wipe a parent folder)', async () => {
  for (const v of ['.', '..', '...', '.hidden']) assert.throws(() => makeBundle({ 'core/a.mjs': 'x' }, v), /bad version/, v);
  const dots = gzipSync(JSON.stringify({ version: '..', files: { 'core/a.mjs': Buffer.from('x').toString('base64') } }));
  assert.throws(() => readBundle(dots), /bad bundle/);
  const h = await hubWith({ 'core/a.mjs': 'a' });
  try {
    await h.fleet.publish('abcdef1');
    const root = tmp();
    const keep = join(root, 'keep.txt'); writeFileSync(keep, 'still here');
    const signed = async (u, o) => {
      if (u.endsWith('/manifest')) return new Response(JSON.stringify({ version: '..', sha256: sha(dots), sig: sign(dots, h.key().privateKey) }));
      if (u.endsWith('/bundle')) return new Response(dots);
      return fetch(u, o);
    };
    assert.notEqual(await follower(h, root, { fetch: signed }).poll(), 'ok');
    assert.equal(readFileSync(keep, 'utf8'), 'still here');
  } finally { h.fleet.stop(); }
});
