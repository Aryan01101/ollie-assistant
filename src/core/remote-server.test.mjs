// The phone / second-computer web app API over HTTP: auth, the /day /needs /chat /level routes, the /app shell, TLS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:https';
import { startRemoteServer, remoteToken, ensureTls, buildStamp } from './remote-server.mjs';

test('remoteToken: created once, at least 32 chars, reused', () => {
  const d = mkdtempSync(join(tmpdir(), 'remote-'));
  const a = remoteToken(d);
  assert.ok(a.length >= 32);
  assert.equal(remoteToken(d), a);
  assert.equal(readFileSync(join(d, 'remote-token.txt'), 'utf8'), a);
});

function fakeRemote() {
  const calls = [];
  return {
    calls,
    day: () => ({ date: '2026-12-21', kind: 'normal', quiet: false, tasks: [{ n: 1, title: 'Write the quarterly report', minutes: 45, status: 'open', why: '' }] }),
    dayDo: (op, n) => { calls.push(['day', op, n]); return op === 'did' ? 'Done. Nice.' : 'ok'; },
    needs: () => [{ n: 7, title: 'Writer', summary: 'npm install x', category: 'install' }],
    answer: (n, allow) => { calls.push(['needs', n, allow]); return n === 7; },
    chatLog: () => [{ role: 'user', text: 'hi', at: 1 }],
    chat: async (text) => { calls.push(['chat', text]); if (text === 'boom') throw new Error('secret detail'); return { reply: `echo: ${text}` }; },
    level: () => ({ level: 3, into: 10, need: 140, rank: 'D', next: '3 more claims', stats: {} }),
  };
}
async function setupRemote() {
  const token = 'd'.repeat(64), remote = fakeRemote(), logs = [];
  const srv = await startRemoteServer({ remote, token, port: 0, log: (l) => logs.push(l) });
  const base = `http://127.0.0.1:${srv.port}`;
  const call = (path, body, tok = token) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${tok}` }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return { srv, base, call, remote, logs, token };
}
const ROUTES = ['/day', '/needs', '/chat', '/level'];

test('remote: every new route needs the token (401 with none or a wrong one)', async () => {
  const { srv, base, call } = await setupRemote();
  try {
    for (const r of ROUTES) {
      assert.equal((await fetch(base + r)).status, 401, `GET ${r}`);
      assert.equal((await fetch(base + r, { method: 'POST', body: '{}' })).status, 401, `POST ${r}`);
      assert.equal((await call(r, undefined, 'x'.repeat(64))).status, 401, `GET ${r} wrong token`);
      assert.equal((await call(r, { op: 'free' }, 'x'.repeat(64))).status, 401, `POST ${r} wrong token`);
    }
  } finally { srv.close(); }
});

test('remote: GET /day, /needs, /chat, /level with the token', async () => {
  const { srv, call } = await setupRemote();
  try {
    assert.equal((await (await call('/day')).json()).tasks[0].title, 'Write the quarterly report');
    assert.equal((await (await call('/needs')).json()).cards[0].n, 7);
    assert.deepEqual((await (await call('/chat')).json()).messages, [{ role: 'user', text: 'hi', at: 1 }]);
    assert.equal((await (await call('/level')).json()).level, 3);
    assert.equal((await call('/level', {})).status, 405, 'level is read-only');
    assert.equal((await call('/day/x')).status, 404);
  } finally { srv.close(); }
});

test('remote: POST /day runs the pc did/skip/later/busy/free path; bad input 400', async () => {
  const { srv, call, remote } = await setupRemote();
  try {
    assert.equal((await (await call('/day', { op: 'did', n: 1 })).json()).reply, 'Done. Nice.');
    assert.equal((await call('/day', { op: 'busy' })).status, 200);
    assert.deepEqual(remote.calls, [['day', 'did', 1], ['day', 'busy', undefined]]);
    for (const b of [{ op: 'did' }, { op: 'did', n: '1' }, { op: 'did', n: 0 }, { op: 'did', n: 1.5 }, { op: 'hold', n: 1 }, { op: 'free', n: 1 }, {}, [], null, 5])
      assert.equal((await call('/day', b)).status, 400, JSON.stringify(b));
    assert.equal((await call('/day', '{oops')).status, 400, 'bad json');
    assert.equal(remote.calls.length, 2, 'nothing ran on bad input');
  } finally { srv.close(); }
});

test('remote: POST /needs answers by card number like pc allow/deny; gone 409; bad input 400', async () => {
  const { srv, call, remote } = await setupRemote();
  try {
    assert.equal((await call('/needs', { n: 7, allow: true })).status, 200);
    assert.equal((await call('/needs', { n: 8, allow: false })).status, 409);
    for (const b of [{ n: 7 }, { n: 7, allow: 'yes' }, { n: -1, allow: true }, { allow: true }]) assert.equal((await call('/needs', b)).status, 400, JSON.stringify(b));
    assert.deepEqual(remote.calls, [['needs', 7, true], ['needs', 8, false]]);
  } finally { srv.close(); }
});

test('remote: POST /chat goes to the companion chat; empty or long text 400; errors stay vague', async () => {
  const { srv, call, remote, logs } = await setupRemote();
  try {
    assert.equal((await (await call('/chat', { text: '  pc today ' })).json()).reply, 'echo: pc today');
    assert.deepEqual(remote.calls, [['chat', 'pc today']]);
    for (const b of [{ text: '' }, { text: '   ' }, { text: 5 }, { text: 'x'.repeat(2001) }]) assert.equal((await call('/chat', b)).status, 400);
    const e = await call('/chat', { text: 'boom' });
    assert.equal(e.status, 500);
    assert.doesNotMatch(await e.text(), /secret/);
    assert.match(logs.join('\n'), /remote chat: secret detail/);
  } finally { srv.close(); }
});

test('remote: body size limit is 413 on the new routes', async () => {
  const { srv, call } = await setupRemote();
  try {
    for (const r of ['/day', '/needs', '/chat']) {
      const big = await call(r, { text: 'x'.repeat(70_000) }).catch(() => ({ status: 413 }));
      assert.equal(big.status, 413, r);
    }
  } finally { srv.close(); }
});

test('remote: a stream that is off (null) answers 404 off; unknown paths 404', async () => {
  const { srv, call, remote } = await setupRemote();
  try {
    remote.day = () => null; remote.level = () => null; remote.dayDo = () => null;
    for (const r of ['/day', '/level']) { const res = await call(r); assert.deepEqual([res.status, await res.json()], [404, { error: 'off' }], r); }
    assert.equal((await call('/day', { op: 'free' })).status, 404);
    for (const r of ['/sessions', '/x', '/']) assert.equal((await call(r)).status, 404, r);
  } finally { srv.close(); }
});

test('binds to loopback by default', async () => {
  const { srv } = await setupRemote();
  try { assert.equal(srv.host, '127.0.0.1'); } finally { srv.close(); }
});

test('/app shell: served without a token, strict CSP, no token in the markup; other paths still need the token', async () => {
  const { srv, base, token } = await setupRemote();
  try {
    for (const [p, type] of [['/app', 'text/html'], ['/app/app.js', 'text/javascript'], ['/app/app.css', 'text/css'], ['/app/tokens.css', 'text/css'],
      ['/app/manifest.webmanifest', 'application/manifest+json'], ['/app/icon.png', 'image/png'], ['/app/fresh.js', 'text/javascript']]) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers.get('content-type'), type, p);
      assert.equal(r.headers.get('cache-control'), 'no-cache', `${p} is revalidated, so the phone always gets the PC's latest`);
      assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
      assert.ok(!(await r.text()).includes(token), `${p} carries no token`);
    }
    assert.equal((await fetch(`${base}/app/../core/remote-server.mjs`)).status, 401, 'nothing else is served without a token');
    assert.equal((await fetch(`${base}/app/x.js`)).status, 401);
    assert.equal((await fetch(`${base}/app`, { method: 'POST' })).status, 401);
  } finally { srv.close(); }
});

test('/version: no token, never cached, the build stamp; data routes still need the token', async () => {
  const { srv, base } = await setupRemote();
  try {
    const r = await fetch(`${base}/version`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const { version } = await r.json();
    assert.equal(version, buildStamp());
    assert.match(version, /^\d+\.\d+\.\d+\+[0-9a-z]+$/);
    for (const p of ['/day', '/needs', '/chat', '/level']) assert.equal((await fetch(base + p)).status, 401, p);
    assert.equal((await fetch(`${base}/version`, { method: 'POST' })).status, 401);
  } finally { srv.close(); }
});

test('home-screen app: manifest is standalone with the hub colours, index.html has the iOS tags', async () => {
  const { srv, base } = await setupRemote();
  try {
    const m = await (await fetch(`${base}/app/manifest.webmanifest`)).json();
    assert.equal(m.name, 'Ollie');
    assert.equal(m.display, 'standalone');
    assert.equal(m.start_url, '/app');
    const gray1 = /--gray-1:\s*(#[0-9a-f]{6})/.exec(await (await fetch(`${base}/app/tokens.css`)).text())[1];
    assert.equal(m.theme_color, gray1);
    assert.equal(m.background_color, gray1);
    assert.equal((await fetch(base + m.icons[0].src)).status, 200);
    const html = await (await fetch(`${base}/app`)).text();
    for (const t of ['apple-mobile-web-app-capable', 'apple-mobile-web-app-title', 'rel="apple-touch-icon"', 'rel="manifest"', 'id="updated"']) assert.ok(html.includes(t), t);
  } finally { srv.close(); }
});

test('TLS: self-signed cert made once, pinned client works, token never sent in clear', async () => {
  const d = mkdtempSync(join(tmpdir(), 'remote-tls-'));
  const a = ensureTls(d, '127.0.0.1');
  assert.match(a.fingerprint256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(ensureTls(d, '127.0.0.1').fingerprint256, a.fingerprint256, 'reused, not remade');
  const token = 'c'.repeat(64);
  const srv = await startRemoteServer({ remote: fakeRemote(), token, port: 0, tls: a });
  try {
    assert.equal(srv.scheme, 'https');
    const get = (ca) => new Promise((ok, fail) => request({ host: '127.0.0.1', port: srv.port, path: '/level', ca, headers: { authorization: `Bearer ${token}` } },
      (r) => { r.resume(); ok(r.statusCode); }).on('error', fail).end());
    assert.equal(await get(a.cert), 200);
    await assert.rejects(get(undefined), /self[- ]signed|certificate/i, 'an unpinned client refuses the cert');
    const plain = await fetch(`http://127.0.0.1:${srv.port}/level`).then((r) => r.status, () => 'refused');
    assert.notEqual(plain, 200, 'plain http is not served');
  } finally { srv.close(); }
});
