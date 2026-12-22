import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from './server.mjs';
import { readCtx, writeCtx } from './ctx.mjs';

const post = (port, token, body) => fetch(`http://127.0.0.1:${port}/approval`, {
  method: 'POST', headers: token ? { 'x-ollie-token': token } : {}, body: JSON.stringify(body),
});

test('writes only port+token to ctx, serves level/away from memory on GET /ctx, rejects a bad token', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ollie-srv-'));
  writeCtx(dataDir, { level: 'master', away: false, alwaysAllow: ['send'] });
  const live = { level: 'watch', away: true, alwaysAllow: [] };
  const srv = await startServer({ engine: { requestApproval: async () => true }, dataDir, getCtx: () => live });
  try {
    assert.deepEqual(readCtx(dataDir), { port: srv.port, token: srv.token });
    const get = (token) => fetch(`http://127.0.0.1:${srv.port}/ctx`, { headers: token ? { 'x-ollie-token': token } : {} });
    assert.deepEqual(await (await get(srv.token)).json(), live);
    assert.equal((await get('nope')).status, 403);
    assert.equal((await post(srv.port, null, {})).status, 403);
    assert.equal((await post(srv.port, 'nope', {})).status, 403);
  } finally { srv.close(); }
});

test('GET /ctx without a getCtx → 503 (hook then fails closed)', async () => {
  const srv = await startServer({ engine: {}, dataDir: mkdtempSync(join(tmpdir(), 'ollie-srv-')) });
  try {
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}/ctx`, { headers: { 'x-ollie-token': srv.token } })).status, 503);
  } finally { srv.close(); }
});

test('client disconnects before the answer → card answered as denied', async () => {
  const answered = [];
  let finish;
  const engine = {
    requestApproval: (req, { onCard }) => { onCard('c1'); return new Promise((r) => { finish = r; }); },
    answerCard: (id, allow) => { answered.push([id, allow]); finish(false); },
  };
  const srv = await startServer({ engine, dataDir: mkdtempSync(join(tmpdir(), 'ollie-srv-')) });
  try {
    const ac = new AbortController();
    const p = fetch(`http://127.0.0.1:${srv.port}/approval`, { method: 'POST', headers: { 'x-ollie-token': srv.token }, body: '{}', signal: ac.signal }).catch(() => {});
    while (!finish) await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    await p;
    while (!answered.length) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(answered, [['c1', false]]);
  } finally { srv.close(); }
});

test('fake engine allows → {allow:true}, body mapped to requestApproval', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ollie-srv-'));
  let got;
  const srv = await startServer({ engine: { requestApproval: async (req) => { got = req; return true; } }, dataDir });
  try {
    const res = await post(srv.port, srv.token, { tool_name: 'Bash', tool_input: { command: 'x' }, category: 'install', reason: 'r', session_id: 's1' });
    assert.deepEqual(await res.json(), { allow: true });
    assert.deepEqual(got, { sessionId: 's1', tool_name: 'Bash', tool_input: { command: 'x' }, category: 'install', reason: 'r' });
  } finally { srv.close(); }
});

test('two parallel approvals resolve independently', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ollie-srv-'));
  const pending = {};
  const engine = { requestApproval: (req) => new Promise((r) => { pending[req.sessionId] = r; }) };
  const srv = await startServer({ engine, dataDir });
  try {
    const a = post(srv.port, srv.token, { session_id: 'a' }).then((r) => r.json());
    const b = post(srv.port, srv.token, { session_id: 'b' }).then((r) => r.json());
    while (!pending.a || !pending.b) await new Promise((r) => setTimeout(r, 10));
    pending.b(false);
    assert.deepEqual(await b, { allow: false });
    let aDone = false;
    a.then(() => { aDone = true; });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(aDone, false);
    pending.a(true);
    assert.deepEqual(await a, { allow: true });
  } finally { srv.close(); }
});

test('MCP approve tool → core → {behavior}', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const dataDir = mkdtempSync(join(tmpdir(), 'ollie-srv-'));
  let got;
  const srv = await startServer({ engine: { requestApproval: async (req) => { got = req; return req.tool_name === 'Bash'; } }, dataDir });
  const client = new Client({ name: 't', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(import.meta.dirname, '..', 'mcp', 'approve.mjs'), dataDir] }));
  try {
    const ask = async (tool_name) => JSON.parse((await client.callTool({ name: 'approve', arguments: { tool_name, input: { command: 'x' } } })).content[0].text);
    assert.deepEqual(await ask('Bash'), { behavior: 'allow', updatedInput: { command: 'x' } });
    assert.equal(got.category, 'auto-mode');
    assert.deepEqual(await ask('Write'), { behavior: 'deny', message: 'Denied by user' });
  } finally { await client.close(); srv.close(); }
});

test('POST /event: token-checked, 202 at once, only the three fields reach onEvent', async () => {
  let got;
  const srv = await startServer({ engine: {}, dataDir: mkdtempSync(join(tmpdir(), 'ollie-srv-')), onEvent: (e) => { got = e; throw new Error('ignored'); } });
  try {
    const ev = (token) => fetch(`http://127.0.0.1:${srv.port}/event`, { method: 'POST', headers: token ? { 'x-ollie-token': token } : {},
      body: JSON.stringify({ session_id: 's', cwd: 'C:\\x', transcript_path: 'C:\\t.jsonl', extra: 1 }) });
    assert.equal((await ev('nope')).status, 403);
    assert.equal(got, undefined);
    assert.equal((await ev(srv.token)).status, 202);
    while (!got) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(got, { session_id: 's', cwd: 'C:\\x', transcript_path: 'C:\\t.jsonl' });
  } finally { srv.close(); }
});

test('ollie-event hook: posts to /event, skips agents, exits 0 when Ollie is down', async () => {
  const { spawn } = await import('node:child_process');
  const dataDir = mkdtempSync(join(tmpdir(), 'ollie-srv-'));
  const got = [];
  const srv = await startServer({ engine: {}, dataDir, onEvent: (e) => got.push(e) });
  const { OLLIE_PORT, OLLIE_TOKEN, OLLIE_AGENT, ...env } = process.env;
  const hook = (dir, extraEnv = {}) => new Promise((resolve) => {
    const p = spawn(process.execPath, [join(import.meta.dirname, '..', 'bin', 'ollie-event.mjs'), dir], { env: { ...env, ...extraEnv } });
    p.stdin.end(JSON.stringify({ session_id: 's1', transcript_path: 'C:\\t.jsonl', cwd: 'C:\\w', stop_hook_active: false }));
    p.on('exit', resolve);
  });
  try {
    assert.equal(await hook(dataDir), 0);
    while (!got.length) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(got, [{ session_id: 's1', cwd: 'C:\\w', transcript_path: 'C:\\t.jsonl' }]);
    assert.equal(await hook(dataDir, { OLLIE_AGENT: '1' }), 0);
  } finally { srv.close(); }
  assert.equal(await hook(dataDir), 0); // server closed
  assert.equal(await hook(mkdtempSync(join(tmpdir(), 'ollie-srv-'))), 0); // no ctx.json
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(got.length, 1);
});
