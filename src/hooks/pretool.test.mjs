import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeCtx } from '../core/ctx.mjs';
import { postApproval } from './pretool.mjs';
import { buildAgentFiles } from '../core/agent-settings.mjs';
import { readFileSync } from 'node:fs';

const hook = join(import.meta.dirname, 'pretool.mjs');
const call = { session_id: 's1', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: 'D:\\work\\demo\\a.txt', content: 'x' } };

function runHook(dataDir, input = call) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [hook, dataDir]);
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => resolve(JSON.parse(out).hookSpecificOutput));
    p.stdin.end(JSON.stringify(input));
  });
}

// Fake core: GET /ctx serves `live` (null → 503), POST /approval answers allow after delayMs.
function stub(delayMs, seen = [], live = { level: 'assist', away: false, alwaysAllow: [] }) {
  const srv = createServer((req, res) => {
    if (req.method === 'GET') {
      seen.push({ get: req.url, token: req.headers['x-ollie-token'] });
      res.statusCode = live ? 200 : 503;
      return res.end(JSON.stringify(live ?? {}));
    }
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ token: req.headers['x-ollie-token'], body: JSON.parse(body) });
      setTimeout(() => res.end(JSON.stringify({ allow: true })), delayMs);
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

// On disk: port+token, plus a forged master/away=false that the hook must ignore.
const ctxDir = (port) => {
  const d = mkdtempSync(join(tmpdir(), 'ollie-hook-'));
  writeCtx(d, { level: 'master', away: false, port, token: 'tok', alwaysAllow: ['send', 'install'] });
  return d;
};

test('ctx missing → deny', async () => {
  const out = await runHook(mkdtempSync(join(tmpdir(), 'ollie-hook-')));
  assert.equal(out.permissionDecision, 'deny');
});

test('guard deny is printed without asking for approval', async () => {
  const seen = [];
  const srv = await stub(0, seen);
  const out = await runHook(ctxDir(srv.address().port), { ...call, tool_name: 'Bash', tool_input: { command: 'rm x' } });
  srv.close();
  assert.equal(out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /ollie-trash/);
  assert.ok(seen.every((s) => s.get));
});

test('level comes from the core, not from ctx.json on disk', async () => {
  const seen = [];
  const srv = await stub(0, seen, { level: 'watch', away: false, alwaysAllow: [] });
  const out = await runHook(ctxDir(srv.address().port), { ...call, tool_name: 'Bash', tool_input: { command: 'echo hi' } });
  srv.close();
  assert.equal(out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /Watch/);
  assert.deepEqual(seen[0], { get: '/ctx', token: 'tok' });
});

test('core has no ctx (503) → deny', async () => {
  const srv = await stub(0, [], null);
  const out = await runHook(ctxDir(srv.address().port));
  srv.close();
  assert.equal(out.permissionDecision, 'deny');
});

test('postApproval gives up after its timeout', async () => {
  const srv = await stub(5000);
  const t0 = Date.now();
  await assert.rejects(postApproval({ port: srv.address().port, token: 'tok' }, {}, 200));
  assert.ok(Date.now() - t0 < 2000);
  srv.closeAllConnections();
  srv.close();
});

test('hook timeout (43500 s) outlasts the 12 h card plus the hook giving up 120 s early', () => {
  const d = mkdtempSync(join(tmpdir(), 'ollie-hook-'));
  const { settingsPath } = buildAgentFiles(d, 'C:\\x');
  assert.equal(JSON.parse(readFileSync(settingsPath, 'utf8')).hooks.PreToolUse[0].hooks[0].timeout, 43500);
});

test('ask → core allows (slow 2 s stub) → allow, with token and body', async () => {
  const seen = [];
  const srv = await stub(2000, seen);
  const out = await runHook(ctxDir(srv.address().port));
  srv.close();
  assert.equal(out.permissionDecision, 'allow');
  assert.equal(seen[1].token, 'tok');
  assert.equal(seen[1].body.session_id, 's1');
  assert.equal(seen[1].body.tool_name, 'Write');
});

test('ask → core refuses connections → deny within 3 s', async () => {
  const srv = await stub(0);
  const port = srv.address().port;
  await new Promise((r) => srv.close(r));
  const t0 = Date.now();
  const out = await runHook(ctxDir(port));
  assert.equal(out.permissionDecision, 'deny');
  assert.ok(Date.now() - t0 < 3000);
});
