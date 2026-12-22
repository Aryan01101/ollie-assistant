// Remote API for the phone / second-computer web app at /app. Separate from the localhost control server
// (server.mjs), which holds approvals and must never be reachable from the LAN.
// Bearer token from <data>\remote-token.txt; binds 127.0.0.1 unless the user sets remote.host (a LAN or VPN address).
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REMOTE_PORT = 47821;
const MAX_BODY = 64 * 1024;
const MAX_CHAT = 2000;
const DAY_OPS = ['did', 'skip', 'later', 'busy', 'free'];

// The web app shell: a fixed list, so no request path ever reaches the file system. No token needed; every API call needs one.
const UI = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const APP = {
  '/app': ['remote/index.html', 'text/html'], '/app/': ['remote/index.html', 'text/html'], '/app/app.js': ['remote/app.js', 'text/javascript'],
  '/app/app.css': ['remote/app.css', 'text/css'], '/app/tokens.css': ['tokens.css', 'text/css'],
  '/app/manifest.webmanifest': ['remote/manifest.webmanifest', 'application/manifest+json'], '/app/icon.png': ['remote/icon.png', 'image/png'],
  '/app/fresh.js': ['remote/fresh.js', 'text/javascript'],
};
const PKG_VERSION = (() => { try { return JSON.parse(readFileSync(join(UI, '..', 'package.json'), 'utf8')).version; } catch { return '0'; } })();
// The build stamp the app polls: app version + newest mtime of the files /app serves, so any change to them shows up
// even without a restart. Read per request (eight stats).
export const buildStamp = () => `${PKG_VERSION}+${Math.max(0, ...Object.values(APP).map(([f]) => { try { return Math.floor(statSync(join(UI, f)).mtimeMs); } catch { return 0; } })).toString(36)}`;
const CSP = "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";
const isN = (n) => Number.isInteger(n) && n >= 1 && n <= 9999;

export function remoteToken(dataDir) {
  const f = join(dataDir, 'remote-token.txt');
  if (existsSync(f)) { const t = readFileSync(f, 'utf8').trim(); if (t.length >= 32) return t; }
  const t = randomBytes(32).toString('hex');
  writeFileSync(f, t, { mode: 0o600 });
  return t;
}

// Self-signed TLS for LAN use, so the bearer token never crosses the network in clear. Clients pin the SHA-256 fingerprint.
// openssl comes with Git for Windows; made once per host and reused.
const OPENSSL = ['C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'openssl'].find((p) => p === 'openssl' || existsSync(p));
export function ensureTls(dir, host) {
  mkdirSync(dir, { recursive: true });
  const key = join(dir, 'remote-key.pem'), cert = join(dir, 'remote-cert.pem'), hostFile = join(dir, 'remote-cert-host.txt');
  if (!existsSync(cert) || !existsSync(key) || (existsSync(hostFile) ? readFileSync(hostFile, 'utf8') : '') !== host) {
    const san = /^[\d.]+$|:/.test(host) ? `IP:${host}` : `DNS:${host}`;
    execFileSync(OPENSSL, ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '825', '-subj', '/CN=ollie-remote',
      '-addext', `subjectAltName=${san},IP:127.0.0.1`, '-keyout', key, '-out', cert], { stdio: 'ignore', windowsHide: true });
    writeFileSync(hostFile, host);
  }
  const pem = readFileSync(cert, 'utf8');
  return { key: readFileSync(key, 'utf8'), cert: pem, fingerprint256: new X509Certificate(pem).fingerprint256 };
}

// remote: { day(), dayDo(op, n), needs(), answer(n, allow), chatLog(), chat(text), level() }, injected by main.mjs
// so this file holds no app state. Each does exactly what a chat command already can. One that returns null = its stream is off (404).
export function startRemoteServer({ remote, token, host = '127.0.0.1', port = REMOTE_PORT, tls = null, log = () => {} }) {
  const want = Buffer.from(`Bearer ${token}`);
  const authed = (req) => { const g = Buffer.from(String(req.headers.authorization ?? '')); return g.length === want.length && timingSafeEqual(g, want); };

  const handler = async (req, res) => {
    const reply = (status, obj) => { if (res.headersSent) return; res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url, 'http://x');
    const file = req.method === 'GET' && APP[url.pathname];
    if (file) {
      let body; try { body = readFileSync(join(UI, file[0])); } catch { return reply(404, { error: 'not found' }); }
      res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      return res.end(body);
    }
    // No token: it says only which build is live, so the app can offer a reload.
    if (req.method === 'GET' && url.pathname === '/version') return reply(200, { version: buildStamp() });
    if (!authed(req)) return reply(401, { error: 'unauthorised' });
    const [, root, verb] = url.pathname.split('/');
    if (!remote || !['day', 'needs', 'chat', 'level'].includes(root) || verb !== undefined) return reply(404, { error: 'not found' });
    // undefined: already answered (413 / 400). Any other value is the parsed JSON, which may still be null or a number.
    const readBody = async () => {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY) return void reply(413, { error: 'too large' }); }
      try { return JSON.parse(raw || '{}'); } catch { return void reply(400, { error: 'bad json' }); }
    };
    const off = () => reply(404, { error: 'off' });
    try {
      if (req.method === 'GET') {
        const v = root === 'day' ? remote.day() : root === 'needs' ? remote.needs() : root === 'chat' ? remote.chatLog() : remote.level();
        if (v == null) return off();
        return reply(200, root === 'needs' ? { cards: v } : root === 'chat' ? { messages: v } : v);
      }
      if (req.method !== 'POST' || root === 'level') return reply(405, { error: 'method' });
      const b = await readBody();
      if (b === undefined) return;
      if (!b || typeof b !== 'object') return reply(400, { error: 'bad input' });
      if (root === 'day') {
        const one = ['did', 'skip', 'later'].includes(b.op);
        if (!DAY_OPS.includes(b.op) || (one ? !isN(b.n) : b.n !== undefined)) return reply(400, { error: 'op is did|skip|later with n, or busy|free' });
        const r = await remote.dayDo(b.op, one ? b.n : undefined);
        return r === null ? off() : reply(200, { reply: r || '' });
      }
      if (root === 'needs') {
        if (!isN(b.n) || typeof b.allow !== 'boolean') return reply(400, { error: 'n and allow (true or false) required' });
        return (await remote.answer(b.n, b.allow)) ? reply(200, { ok: true }) : reply(409, { error: 'That card is no longer waiting.' });
      }
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text || text.length > MAX_CHAT) return reply(400, { error: `text required, up to ${MAX_CHAT} characters` });
      return reply(200, { reply: (await remote.chat(text))?.reply ?? '' });
    } catch (e) {
      log(`remote ${root}: ${e.message}`);
      return reply(500, { error: 'The assistant could not do that.' });
    }
  };
  const server = tls ? createTlsServer({ key: tls.key, cert: tls.cert }, handler) : createServer(handler);

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({
      port: server.address().port, host, scheme: tls ? 'https' : 'http',
      close: () => { server.closeAllConnections(); server.close(); },
    }));
  });
}
