import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runAgent, activityFor } from './agent.mjs';

const fixture = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const run = (scenario, extra = {}) => runAgent({
  prompt: 'hello there', cwd: process.cwd(), systemPrompt: 'sys', settingsPath: 's.json', mcpConfigPath: 'm.json',
  claudePath: [process.execPath, fixture], env: { FAKE_CLAUDE: scenario }, ...extra,
});

test('ok: done carries session id, result and cost; prompt went in on stdin', async () => {
  const a = run('ok', { sessionId: 'old-1' });
  assert.ok(a.pid > 0);
  const d = await a.done;
  assert.equal(d.sessionId, 'sess-123');
  assert.equal(d.isError, false);
  assert.equal(d.costUsd, 0.25);
  assert.match(d.result, /^got: hello there/);
  assert.match(d.result, /--permission-mode auto/);
  assert.match(d.result, /--resume old-1/);
  assert.match(d.result, /path=.*[\\/]bin$/);
});

test('activity and text events fire', async () => {
  const a = run('ok');
  const acts = [], texts = [], sessions = [];
  a.on('activity', (e) => acts.push(e));
  a.on('text', (t) => texts.push(t));
  a.on('session', (s) => sessions.push(s));
  await a.done;
  assert.deepEqual(acts, [{ activity: 'coding', progress: 'Bash: python render.py image x' }]);
  assert.deepEqual(texts, ['working on it']);
  assert.deepEqual(sessions, ['sess-123']); // once, as soon as init arrives (the engine matches approvals by it)
});

test('noresult: exits mid-stream -> isError with stderr', async () => {
  const d = await run('noresult').done;
  assert.equal(d.isError, true);
  assert.equal(d.sessionId, 'sess-123');
  assert.match(d.result, /boom: process crashed/);
});

test('stop() on slow resolves within 5 s', async () => {
  const a = run('slow');
  await new Promise((r) => a.on('activity', r));
  const t0 = Date.now();
  a.stop();
  const d = await a.done;
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(d.isError, true);
});

test('activityFor', () => {
  assert.equal(activityFor('Bash', { command: 'python render.py image x' }), 'coding');
  assert.equal(activityFor('PowerShell', { command: 'dir' }), 'coding');
  assert.equal(activityFor('Write', { file_path: 'a' }), 'coding');
  assert.equal(activityFor('WebFetch', { url: 'u' }), 'researching');
  assert.equal(activityFor('mcp__some-server__get_items', {}), 'thinking');
  assert.equal(activityFor('TodoWrite', {}), 'thinking');
});

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const script = (code) => { const f = join(mkdtempSync(join(tmpdir(), 'ollie-ag-')), 'c.mjs'); writeFileSync(f, code); return f; };

test('tokens = input + output from the result usage; extraArgs and binDir go through', async () => {
  const f = script(`process.stdout.write(JSON.stringify({ type: 'result', session_id: 's', total_cost_usd: 0.1,
    usage: { input_tokens: 100, output_tokens: 20 }, result: process.argv.slice(2).join(' ') + ' path=' + process.env.PATH.split(';')[0] }) + '\\n');`);
  const d = await run('ok', { claudePath: [process.execPath, f], extraArgs: ['--tools', ''], binDir: 'C:\\b' }).done;
  assert.equal(d.tokens, 120);
  assert.match(d.result, /--tools  path=C:\\b$/);
});

test('finishes when the child exits even if a grandchild holds its pipes', async () => {
  const f = script(`import { spawn } from 'node:child_process';
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], { stdio: 'inherit' });
    process.stdout.write(JSON.stringify({ type: 'result', session_id: 's', result: 'ok' }) + '\\n');
    process.exit(0);`);
  const t0 = Date.now();
  const d = await run('ok', { claudePath: [process.execPath, f] }).done;
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(d.result, 'ok');
});
