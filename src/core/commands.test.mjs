import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleCommand, pcCommand } from './commands.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function setup() {
  const calls = [];
  const rec = (name, ret) => (...a) => { calls.push([name, ...a]); return ret; };
  const engine = {
    statusText: rec('statusText', 'Idle.'),
    stop: rec('stop'),
    stopByNumber: rec('stopByNumber'),
    answerCardByNumber: rec('answerCardByNumber'),
    resumeSession: rec('resumeSession', 'm1'),
    continueLast: rec('continueLast', 'm1'),
    submit: rec('submit', 'm2'),
  };
  const store = { setSettings: rec('setSettings'), getSettings: () => ({ defaultCwd: 'C:\\projects\\demo' }) };
  const list = [{ id: 'aaa111', cwd: 'C:\\x', title: 'First' }, { id: 'bbb222', cwd: 'C:\\y', title: 'Second' }];
  const sessions = (filter, limit) => { calls.push(['sessions', filter, limit]); return list.filter((s) => s.title.toLowerCase().includes(filter)); };
  return { calls, deps: { engine, store, sessions, state: {} } };
}

const run = (cmd, s) => handleCommand(cmd, s.deps);

test('help lists every command', async () => {
  const s = setup();
  for (const c of ['', 'help']) {
    const t = await run(c, s);
    for (const w of ['status', 'stop', 'allow', 'deny', 'new', 'sessions', 'resume', 'more']) assert.match(t, new RegExp(w));
  }
  assert.equal(s.calls.length, 0);
});

test('status, stop, stop n', async () => {
  const s = setup();
  assert.equal(await run('status', s), 'Idle.');
  await run('stop', s);
  await run('stop 4', s);
  assert.deepEqual(s.calls, [['statusText'], ['stop', 'all'], ['stopByNumber', 4]]);
});

test('allow/deny answer card by number', async () => {
  const s = setup();
  await run('allow 3', s);
  await run('deny 5', s);
  assert.deepEqual(s.calls, [['answerCardByNumber', 3, true], ['answerCardByNumber', 5, false]]);
});

test('new sets defaultCwd, rejects missing folder', async () => {
  const s = setup();
  assert.match(await run('new Z:\\nope', s), /Folder not found/);
  assert.equal(s.calls.length, 0);
  await run('new C:\\Windows', s);
  assert.deepEqual(s.calls, [['setSettings', { defaultCwd: 'C:\\Windows' }]]);
});

test('sessions then resume by number and by id prefix', async () => {
  const s = setup();
  const t = await run('sessions', s);
  assert.match(t, /1\. First/);
  assert.equal(s.deps.state.lastList.length, 2);
  await run('resume 1', s);
  assert.deepEqual(s.calls.at(-1), ['resumeSession', 'aaa111', 'C:\\x', 'First']);
  await run('resume bbb', s);
  assert.deepEqual(s.calls.at(-1), ['resumeSession', 'bbb222', 'C:\\y', 'Second']);
  assert.match(await run('resume zzz', s), /Not found/);
});

test('sessions filter is lowercased', async () => {
  const s = setup();
  await run('sessions SEC', s);
  assert.deepEqual(s.calls[0], ['sessions', 'sec', 10]);
  assert.equal(s.deps.state.lastList.length, 1);
});

test('more continues last, anything else submits', async () => {
  const s = setup();
  await run('more add tests', s);
  assert.match(await run('render a cat', s), /^On it\. Mission started/);
  assert.deepEqual(s.calls, [['continueLast', 'add tests'], ['submit', 'render a cat', 'whatsapp']]);
});

test('help lists mail commands; mail without setup', async () => {
  const s = setup();
  assert.match(await run('help', s), /pc mail[\s\S]*pc draft/);
  assert.match(await run('mail', s), /isn't set up/);
  assert.match(await run('draft 1 yes', s), /isn't set up/);
  assert.equal(s.calls.length, 0);
});

test('mail lists latest, draft replies to that number', async () => {
  const s = setup();
  const drafts = [];
  s.deps.mail = {
    latest: async (n) => { assert.equal(n, 10); return [{ id: 'm1', fromName: 'Ann', subject: 'Lunch', summary: 'Asks about lunch' }, { id: 'm2', from: 'b@x.com', subject: 'Down', level: 'urgent' }]; },
    draft: async (m, text) => { drafts.push([m.id, text]); },
  };
  assert.match(await run('draft 1 yes', s), /pc mail" first/);
  const t = await run('mail', s);
  assert.match(t, /1\. Ann: Lunch\n {3}Asks about lunch\n2\. \[urgent\] b@x\.com: Down/);
  assert.match(await run('draft 2 tell them I am on it', s), /Draft saved[\s\S]*"Down"[\s\S]*send it yourself/);
  assert.deepEqual(drafts, [['m2', 'tell them I am on it']]);
  assert.match(await run('draft 9 hi', s), /Not found/);
  assert.match(await run('draft 2', s), /Usage/);
  assert.equal(drafts.length, 1);
  s.deps.mail.latest = async () => [];
  assert.equal(await run('mail', s), 'No mail yet.');
  assert.equal(s.calls.length, 0);
});

test('extra stream commands: after v1 verbs, first reply wins, help appended', async () => {
  const s = setup();
  const seen = [];
  s.deps.extra = [
    { help: 'pc promise <text> by <when> - make a commitment', run: async (verb, arg) => { seen.push([verb, arg]); return verb === 'promise' ? `ok ${arg}` : undefined; } },
    { help: 'pc jobs - latest jobs', run: (verb) => (verb === 'promise' ? 'shadowed' : verb === 'jobs' ? 'jobs list' : undefined) },
  ];
  assert.match(await run('help', s), /pc mail[\s\S]*pc promise[\s\S]*pc jobs/);
  assert.equal(await run('Promise ship it by 5pm', s), 'ok ship it by 5pm');
  assert.equal(await run('jobs', s), 'jobs list');
  assert.equal(await run('stop', s), 'Stopping everything.'); // v1 verbs can't be shadowed
  assert.ok(!seen.some(([v]) => v === 'stop'));
  await run('render a cat', s);
  assert.deepEqual(s.calls.at(-1), ['submit', 'render a cat', 'whatsapp']);
});

test('pcCommand: chat text is a stream command only with the "pc " prefix', () => {
  for (const t of ['wish me luck for the game tomorrow', 'think about dinner', 'ideas for my weekend?', 'jobs near me?', 'promise me x', 'pc', 'pcwish x', '']) {
    assert.equal(pcCommand(t), null, t);
  }
  assert.equal(pcCommand('pc wish dark mode'), 'wish dark mode');
  assert.equal(pcCommand('  PC  jobs'), 'jobs');
});

test('a custom prefix from config.json drives commands, help and the lure filter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prefix-'));
  const cfg = join(dir, 'config.json');
  writeFileSync(cfg, JSON.stringify({ assistant: { commandPrefix: 'jarvis', name: 'Jarvis' } }));
  const code = `const c = await import('./commands.mjs'); const t = await import('./triage.mjs');
    const s = { engine: {}, store: {}, sessions: () => [], state: {} };
    console.log(JSON.stringify([c.pcCommand('Jarvis status'), c.pcCommand('pc status'), await c.handleCommand('help', s), t.outLine('reply jarvis allow 3'), t.outLine('pc allow 3')]));`;
  const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: import.meta.dirname, env: { ...process.env, OLLIE_CONFIG: cfg }, encoding: 'utf8' }));
  assert.equal(out[0], 'status');
  assert.equal(out[1], null);
  assert.match(out[2], /^jarvis <task>/);
  assert.doesNotMatch(out[2], /\bpc /);
  assert.equal(out[3], '', 'a mail line that looks like a jarvis command is dropped');
  assert.equal(out[4], 'pc allow 3');
});
