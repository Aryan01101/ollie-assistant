// Fleet: this PC (the hub) serves signed code bundles over the LAN; followers on other devices verify, test, then switch.
// Node built-ins only (plus sign/triage), so follower.mjs runs on a Mac or Linux box without Electron.
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { mkdirSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { sign, verify, newKeyPair, fingerprint } from './sign.mjs';
import { clean } from './triage.mjs';

export const SHARED = ['core/', 'ui/', 'hooks/', 'mcp/', 'bin/', 'main.mjs', 'preload.cjs', 'follower.mjs', 'package.json', 'package-lock.json'];
const SECRET = /(^|\/)(data|node_modules|dist)\/|\.(bin|pem)$|token/i;
const MAX_FILES = 2000;
const MAX_BYTES = 50 * 2 ** 20;
const VERSION = /^\w[\w.-]{0,63}$/; // it becomes a folder name on the follower: must start with a word char, so never '.' or '..'

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
// Forward slashes, relative, no '..', no drive letter or ':' (Windows streams), inside SHARED, never a secret.
export const shippable = (rel) => typeof rel === 'string' && rel.length < 260 && !/[\\:\0]/.test(rel) && !rel.startsWith('/')
  && rel.split('/').every((s) => s && s !== '.' && s !== '..')
  && SHARED.some((p) => (p.endsWith('/') ? rel.startsWith(p) : rel === p)) && !SECRET.test(rel);

export function makeBundle(files, version) {
  if (!VERSION.test(String(version))) throw new Error(`bad version ${version}`);
  const out = {};
  for (const [rel, body] of Object.entries(files)) {
    if (!shippable(rel)) throw new Error(`refused to ship ${rel}`);
    out[rel] = Buffer.from(body).toString('base64');
  }
  return gzipSync(JSON.stringify({ version, files: out }));
}

export function readBundle(buf) {
  // base64 is 4/3 of the bytes; the decoded total is checked below.
  const j = JSON.parse(gunzipSync(buf, { maxOutputLength: Math.ceil(MAX_BYTES * 4 / 3) + 2 ** 20 }).toString());
  if (!j || !VERSION.test(String(j.version)) || !j.files || typeof j.files !== 'object') throw new Error('bad bundle');
  const entries = Object.entries(j.files);
  if (entries.length > MAX_FILES) throw new Error('too many files');
  const files = {};
  let total = 0;
  for (const [rel, b64] of entries) {
    if (!shippable(rel) || typeof b64 !== 'string') throw new Error(`bad path ${rel}`);
    files[rel] = Buffer.from(b64, 'base64');
    if ((total += files[rel].length) > MAX_BYTES) throw new Error('bundle too big');
  }
  return { version: j.version, files };
}

// Files that are Windows by design; anything else with Windows-only bits gets a warning before publishing.
export const WINDOWS_ONLY = ['main.mjs', 'core/agent.mjs', 'core/agent-settings.mjs', 'core/guard.mjs', 'core/search.mjs',
  'core/vision.mjs', 'core/sysstats.mjs', 'core/blocker.mjs', 'hooks/pretool.mjs', 'mcp/approve.mjs', 'bin/ollie-trash.mjs'];
const WIN_BITS = [[/\b[a-z]:\\/i, 'hard-coded C:\\ path'], [/\\\\\\\\\w/, '\\\\ (UNC) path'], [/powershell/i, 'powershell'],
  [/taskkill/i, 'taskkill'], [/\.cmd\b/i, '.cmd file']];

export function checkPortable(files) {
  const out = [];
  for (const [file, body] of Object.entries(files)) {
    // Tests are skipped: the follower runs them, which is the real portability check.
    if (WINDOWS_ONLY.includes(file) || /\.cmd$/i.test(file) || /\.test\.mjs$/.test(file) || !/\.(m?js|cjs)$/.test(file)) continue;
    String(body).split('\n').forEach((text, i) => {
      if (text.includes('process.platform')) return;
      const hit = WIN_BITS.find(([re]) => re.test(text));
      if (hit) out.push({ file, line: i + 1, why: hit[1] });
    });
  }
  return out;
}

// LAN server for followers. Every route needs the Bearer token; it serves only the in-memory release, never a disk path.
export function startHub({ port, token, getRelease, onReport, log = () => {}, host = '0.0.0.0' }) {
  if (!token) throw new Error('fleet hub needs a token');
  const want = Buffer.from(`Bearer ${token}`);
  const server = createServer(async (req, res) => {
    const reply = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type });
      res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    const given = Buffer.from(String(req.headers.authorization ?? ''));
    if (given.length !== want.length || !timingSafeEqual(given, want)) return reply(401, { error: 'bad token' });
    const route = `${req.method} ${req.url}`;
    const rel = getRelease();
    if (route === 'GET /fleet/manifest' && rel) return reply(200, { version: rel.version, sha256: rel.sha256, sig: rel.sig });
    if (route === 'GET /fleet/bundle' && rel) return reply(200, rel.bundle, 'application/gzip');
    if (route !== 'POST /fleet/report') return reply(404, { error: 'not found' });
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 4096) { reply(413, { error: 'too big' }); return req.destroy(); }
    }
    try { reply(onReport(JSON.parse(raw)) ? 200 : 400, {}); } catch (e) { log(`fleet report refused: ${e.message}`); reply(400, { error: 'bad report' }); }
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => ok({ port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}

const STATUSES = ['ok', 'failed', 'rejected', 'pending'];
const lanIps = () => Object.values(networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal).map((a) => a.address);

// Hub side. git(args) -> Promise<Buffer> runs in the repo; loadKey/saveKey keep {publicKey, privateKey} DPAPI-encrypted (main).
export function createFleet({ store, git, loadKey, saveKey, log = () => {}, now = Date.now, ips = lanIps, host }) {
  let hub = null;
  let release = null;
  let pubs = 0; // the latest publish call wins, whichever finishes first
  let portability = [];
  const cfg = () => store.getSettings().fleet;
  const setCfg = (p) => store.setSettings({ fleet: { ...cfg(), ...p } });

  function onReport(r) {
    if (!r || typeof r.name !== 'string' || !/^[\w .-]{1,64}$/.test(r.name)) return false;
    const old = store.list('devices').find((d) => d.name === r.name);
    if (!old && store.list('devices').length >= 50) return false;
    store.put('devices', { id: old?.id, name: r.name, platform: clean(r.platform).slice(0, 20), version: clean(r.version).slice(0, 64),
      lastSeen: now(), status: STATUSES.includes(r.status) ? r.status : 'failed', detail: clean(r.detail) });
    return true;
  }
  async function startHub_() {
    hub?.close();
    hub = await startHub({ port: cfg().port, token: cfg().token, getRelease: () => release, onReport, log, host });
    log(`fleet hub on port ${hub.port}`);
  }
  function stop() { hub?.close(); hub = null; }

  async function publish(commit) {
    if (!cfg().enabled) return { version: null };
    if (!/^[0-9a-f]{7,40}$/i.test(String(commit))) throw new Error('bad commit');
    const mine = ++pubs;
    const key = loadKey();
    if (!key) throw new Error('no fleet key: enable the fleet first');
    const tracked = String(await git(['ls-tree', '-r', '--name-only', commit, '--', 'src/'])).split('\n')
      .map((p) => p.trim().slice(4)).filter(shippable);
    const files = {};
    for (const rel of tracked) files[rel] = Buffer.from(await git(['show', `${commit}:src/${rel}`]));
    if (mine !== pubs) return { version: null };
    // The number is the release counter: it is inside the signed bundle, and followers only ever move up.
    const version = `${commit.slice(0, 7)}-${store.nextNumber()}`;
    const bundle = makeBundle(files, version);
    release = { version, bundle, sha256: sha256(bundle), sig: sign(bundle, key.privateKey) };
    portability = checkPortable(files);
    setCfg({ lastCommit: commit });
    log(`fleet published ${version}: ${tracked.length} files, ${portability.length} portability warnings`);
    return { version };
  }

  async function start() {
    if (!cfg().enabled) return;
    const before = pubs;
    await startHub_();
    // An install publishes from upgrade.start() meanwhile: the older lastCommit must not replace it.
    if (cfg().lastCommit && pubs === before) await publish(cfg().lastCommit).catch((e) => log(`fleet republish failed: ${e.message}`));
  }

  // The token is returned once, by the action that made it; getFleet only ever shows it masked.
  async function action(name) {
    if (name === 'enable') {
      if (!loadKey()) saveKey(newKeyPair());
      const token = cfg().token || randomBytes(32).toString('hex');
      setCfg({ enabled: true, token });
      await startHub_();
      return { token };
    }
    if (name === 'disable') { stop(); setCfg({ enabled: false }); return {}; }
    if (name === 'rotateToken') {
      const token = randomBytes(32).toString('hex');
      setCfg({ token });
      if (cfg().enabled) await startHub_();
      return { token };
    }
    if (name === 'publish') {
      const head = String(await git(['rev-parse', 'HEAD'])).trim();
      return publish(head);
    }
    throw new Error(`unknown fleet action ${name}`);
  }

  function getFleet() {
    const c = cfg();
    const key = loadKey();
    return {
      enabled: c.enabled, url: hub ? ips().map((ip) => `http://${ip}:${hub.port}`) : [],
      fingerprint: key ? fingerprint(key.publicKey) : null, publicKey: key?.publicKey ?? null,
      token: c.token ? `${c.token.slice(0, 4)}…` : null, version: release?.version ?? null,
      devices: store.list('devices'), portability,
    };
  }

  return { start, stop, publish, handlers: { getFleet, fleetAction: action } };
}

// Release counter from a version '<commit7>-<n>'; -1 when there is none.
export const seqOf = (v) => Number(/-(\d+)$/.exec(String(v ?? ''))?.[1] ?? -1);

// Follower side: nothing is written unless the bundle's sha256 and the hub's signature both check out.
export function createFollower({ hubUrl, hubKey, token, root, version = null, fetch = globalThis.fetch, runChecks,
  name = 'follower', platform = process.platform, log = () => {} }) {
  const headers = { authorization: `Bearer ${token}` };
  const report = (status, v, detail = '') => fetch(`${hubUrl}/fleet/report`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ name, platform, version: v ?? version, status, detail: String(detail).slice(0, 500) }),
  }).catch((e) => log(`report failed: ${e.message}`));
  const get = async (path) => {
    const res = await fetch(`${hubUrl}${path}`, { headers });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res;
  };

  async function poll() {
    const m = await (await get('/fleet/manifest')).json();
    if (m.version === version) return 'current';
    const bundle = Buffer.from(await (await get('/fleet/bundle')).arrayBuffer());
    let b;
    try {
      if (sha256(bundle) !== m.sha256 || !verify(bundle, m.sig, hubKey)) throw new Error('signature or sha256 mismatch');
      b = readBundle(bundle); // the version that names folders comes from inside the signed bundle, not the manifest
    } catch (e) {
      await report('rejected', m.version, e.message);
      return 'rejected';
    }
    if (b.version === version) return 'current';
    // A replayed older bundle is still validly signed: refuse anything not newer than what runs, so a fix can't be undone.
    if (version && seqOf(b.version) <= seqOf(version)) {
      await report('rejected', b.version, `not newer than ${version}`);
      return 'rejected';
    }
    const releases = resolve(root, 'releases');
    // Belt and braces with VERSION: the release folder must sit directly inside releases (a bad name would make rmSync below wipe a parent).
    if (!VERSION.test(b.version) || dirname(resolve(releases, b.version)) !== releases) throw new Error(`bad version folder: ${b.version}`);
    const tmp = join(releases, `${b.version}.tmp`);
    rmSync(tmp, { recursive: true, force: true });
    for (const [rel, body] of Object.entries(b.files)) {
      const p = resolve(tmp, rel);
      if (!p.startsWith(tmp + sep)) throw new Error(`escaped stage: ${rel}`);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, body);
    }
    const r = await runChecks(tmp).catch((e) => ({ ok: false, summary: e.message }));
    if (!r.ok) {
      rmSync(tmp, { recursive: true, force: true });
      await report('failed', b.version, r.summary);
      return 'failed';
    }
    const dest = join(releases, b.version);
    rmSync(dest, { recursive: true, force: true });
    renameSync(tmp, dest);
    writeFileSync(join(root, 'current.tmp'), b.version);
    renameSync(join(root, 'current.tmp'), join(root, 'current'));
    version = b.version;
    await report('ok', version, r.summary);
    return 'ok';
  }
  return { poll };
}
