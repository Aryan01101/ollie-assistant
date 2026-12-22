import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createStore } from './store.mjs';
import { createEngine } from './engine.mjs';
import { planMission } from './planner.mjs';

const newStore = () => createStore(mkdtempSync(join(tmpdir(), 'ollie-eng-')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timeout'); await sleep(5); }
}

// Fake runAgent: script(opts) → {result, isError, delay}. Records calls and concurrency.
function fakeAgent(script = () => ({})) {
  const fa = { calls: [], running: 0, maxRunning: 0, active: new Set() };
  fa.run = (opts) => {
    const ev = new EventEmitter();
    const s = { result: 'ok', isError: false, delay: 20, ...script(opts) };
    fa.calls.push(opts); fa.running++; fa.maxRunning = Math.max(fa.maxRunning, fa.running);
    let finish;
    const done = new Promise((r) => { finish = r; });
    const end = (res) => { if (!fa.active.delete(h)) return; fa.running--; finish(res); };
    const h = { pid: 1, opts, done, on: (e, cb) => ev.on(e, cb), emit: (e, v) => ev.emit(e, v),
      stop: () => end({ sessionId: opts.sessionId, result: 'killed', isError: true, costUsd: 0 }) };
    fa.active.add(h);
    if (s.delay !== Infinity) setTimeout(() => end({ sessionId: opts.sessionId || `s-${fa.calls.length}`, result: s.result, isError: s.isError, costUsd: 0.01 }), s.delay);
    return h;
  };
  return fa;
}

const plan = (tasks) => async () => tasks.map((t) => ({ kind: 'other', gpu: false, deps: [], cwd: 'C:\\x', ...t }));

function setup({ tasks, script, notify = () => {}, store = newStore() } = {}) {
  const fa = fakeAgent(script);
  const engine = createEngine({ store, runAgent: fa.run, planMission: plan(tasks || [{ key: 't1', title: 'one' }]), agentFiles: {}, notify });
  return { fa, engine, store };
}
const missionDone = (store, id) => () => ['done', 'failed', 'stopped'].includes(store.get('missions', id).status);

test('deps run in order', async () => {
  const { fa, engine, store } = setup({ tasks: [{ key: 'b', title: 'B', deps: ['a'] }, { key: 'a', title: 'A' }] });
  const id = engine.submit('do it', 'bar');
  await until(missionDone(store, id));
  assert.deepEqual(fa.calls.map((c) => /Your task \(#\d+\): (\w)/.exec(c.prompt)[1]), ['A', 'B']);
  assert.equal(store.get('missions', id).status, 'done');
});

test('six independent tasks run at most 5 at once', async () => {
  const tasks = [1, 2, 3, 4, 5, 6].map((i) => ({ key: `t${i}`, title: `T${i}` }));
  const { fa, engine, store } = setup({ tasks, script: () => ({ delay: 40 }) });
  const id = engine.submit('six', 'bar');
  await until(missionDone(store, id));
  assert.equal(fa.calls.length, 6);
  assert.equal(fa.maxRunning, 5);
});

test('two gpu tasks never overlap', async () => {
  const tasks = [{ key: 'a', title: 'A', gpu: true }, { key: 'b', title: 'B', gpu: true }, { key: 'c', title: 'C' }];
  const { fa, engine, store } = setup({ tasks, script: () => ({ delay: 30 }) });
  let maxGpu = 0;
  store.on('change', () => { maxGpu = Math.max(maxGpu, store.list('tasks', (t) => t.gpu && t.status === 'working').length); });
  const id = engine.submit('gpu', 'bar');
  await until(() => fa.running === 2);
  assert.equal(engine.gpuBusy(), true);
  await until(missionDone(store, id));
  assert.equal(maxGpu, 1);
  assert.equal(engine.gpuBusy(), false);
});

test('a failed dep fails its dependants', async () => {
  const tasks = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B', deps: ['a'] }, { key: 'c', title: 'C', deps: ['b'] }];
  const { fa, engine, store } = setup({ tasks, script: () => ({ isError: true, result: 'boom' }) });
  const id = engine.submit('fail', 'bar');
  await until(missionDone(store, id));
  assert.equal(fa.calls.length, 1);
  const byTitle = Object.fromEntries(store.list('tasks').map((t) => [t.title, t]));
  assert.equal(byTitle.A.status, 'failed');
  assert.equal(byTitle.B.result, 'dependency failed');
  assert.equal(byTitle.C.status, 'failed');
  assert.equal(store.get('missions', id).status, 'failed');
});

test('two approvals resolve independently', async () => {
  const tasks = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }];
  const { fa, engine, store } = setup({ tasks, script: () => ({ delay: Infinity }) });
  engine.submit('ask', 'bar');
  await until(() => fa.running === 2);
  [...fa.active].forEach((h, i) => h.emit('session', `sess-${i}`));
  const p1 = engine.requestApproval({ sessionId: 'sess-0', tool_name: 'Bash', tool_input: { command: 'npm i x' }, category: 'install', reason: 'installs x' });
  const p2 = engine.requestApproval({ sessionId: 'sess-1', tool_name: 'Bash', tool_input: { command: 'send' }, category: 'send', reason: 'sends' });
  const cards = store.list('cards');
  assert.equal(cards.length, 2);
  assert.ok(cards.every((c) => c.status === 'pending'));
  assert.equal(store.get('tasks', cards[0].taskId).status, 'needs_you');
  engine.answerCardByNumber(cards[1].n, false);
  assert.equal(await p2, false);
  assert.equal(store.get('cards', cards[0].id).status, 'pending');
  engine.answerCard(cards[0].id, true, true);
  assert.equal(await p1, true);
  assert.equal(store.get('tasks', cards[0].taskId).status, 'working');
  assert.deepEqual(store.getSettings().alwaysAllow, ['install']);
  engine.stop('all');
});

test('an unanswered approval is denied after 12 h', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, store } = setup();
  const p = engine.requestApproval({ sessionId: 'nobody', tool_name: 'Bash', tool_input: {}, category: 'payment', reason: 'pay' });
  t.mock.timers.tick(12 * 3600 * 1000);
  assert.equal(await p, false);
  assert.equal(store.list('cards')[0].status, 'denied');
});

test('recover resumes a working task once', async () => {
  const store = newStore();
  const m = store.put('missions', { text: 'x', source: 'bar', status: 'running', createdAt: Date.now() });
  const t = store.put('tasks', { n: 1, missionId: m.id, title: 'A', kind: 'other', gpu: false, deps: [], cwd: 'C:\\x', status: 'working', sessionId: 'S1', resumed: false });
  const a = setup({ store, script: () => ({ delay: Infinity }) });
  a.engine.recover();
  assert.equal(a.fa.calls.length, 1);
  assert.equal(a.fa.calls[0].sessionId, 'S1');
  assert.match(a.fa.calls[0].prompt, /Ollie restarted/);
  // Second crash: no second resume.
  const b = setup({ store });
  b.engine.recover();
  assert.equal(b.fa.calls.length, 0);
  assert.equal(store.get('tasks', t.id).status, 'failed');
});

test('planner prose falls back to one task', async () => {
  const fa = fakeAgent(() => ({ result: 'Sure! I would split this into a few steps.' }));
  const tasks = await planMission('make a logo for the shop', { runAgent: fa.run, cwd: 'C:\\projects\\demo', agentFiles: {} });
  assert.deepEqual(tasks, [{ key: 't1', title: 'make a logo for the shop', kind: 'other', gpu: false, deps: [], cwd: 'C:\\projects\\demo' }]);
  const empty = await planMission('x', { runAgent: fakeAgent(() => ({ result: '{"tasks":[]}' })).run, cwd: 'C:\\p', agentFiles: {} });
  assert.equal(empty.length, 1);
});

test('planner parses the last fenced json', async () => {
  const out = 'plan:\n```json\n{"tasks":[{"key":"a","title":"A","kind":"code","gpu":false,"deps":["zz"]}]}\n```';
  const tasks = await planMission('x', { runAgent: fakeAgent(() => ({ result: out })).run, cwd: 'C:\\p', agentFiles: {} });
  assert.deepEqual(tasks, [{ key: 'a', title: 'A', kind: 'code', gpu: false, deps: [], cwd: 'C:\\p' }]);
});

test('mission never sticks in planning when the planner throws', async () => {
  const store = newStore();
  const fa = fakeAgent();
  const engine = createEngine({ store, runAgent: fa.run, planMission: async () => { throw new Error('x'); }, agentFiles: {} });
  const id = engine.submit('hello', 'bar');
  await until(missionDone(store, id));
  assert.equal(store.get('missions', id).status, 'done');
});

test('mission finish calls notify and stores a chat row', async () => {
  const notify = mock.fn();
  const { engine, store } = setup({ notify, script: () => ({ result: 'wrote C:\\x\\a.txt' }) });
  const id = engine.submit('write', 'whatsapp');
  await until(missionDone(store, id));
  await until(() => notify.mock.callCount() === 1);
  const [summary, mission] = notify.mock.calls[0].arguments;
  assert.equal(summary, '• one: wrote C:\\x\\a.txt');
  assert.equal(mission.id, id);
  assert.equal(store.list('chats')[0].role, 'ollie');
  assert.equal(engine.usageToday().tasks, 1);
});

test('continueLast resumes the last task session; stop clears planned', async () => {
  const { fa, engine, store } = setup();
  const id = engine.submit('first', 'chat');
  await until(missionDone(store, id));
  const sid = store.list('tasks')[0].sessionId;
  assert.equal(engine.continueLast('more please'), id);
  await until(() => fa.calls.length === 2);
  assert.equal(fa.calls[1].sessionId, sid);
  await until(missionDone(store, id));

  const r = engine.resumeSession('OLD', 'C:\\y', 'old chat');
  engine.continueLast('go on');
  await until(() => fa.calls.length === 3);
  assert.equal(fa.calls[2].sessionId, 'OLD');
  await until(missionDone(store, r));

  const s = setup({ tasks: [{ key: 'a', title: 'A' }, { key: 'b', title: 'B', deps: ['a'] }], script: () => ({ delay: Infinity }) });
  const m2 = s.engine.submit('long', 'bar');
  await until(() => s.fa.running === 1);
  s.engine.stop('all');
  await until(missionDone(s.store, m2));
  assert.ok(s.store.list('tasks').every((t) => t.status === 'stopped'));
  assert.equal(s.fa.running, 0);
});

test('continueLast skips background missions and keeps the resumed job\'s extraArgs and limits', async () => {
  const fa = fakeAgent(), store = newStore();
  const engine = createEngine({ store, runAgent: fa.run, planMission: plan([{ key: 't1', title: 'one' }]), agentFiles: {}, background: ['look'] });
  const job = engine.runJob('scout', 'scout', { cwd: 'C:\\x', extraArgs: ['--tools', 'WebSearch'], limits: { level: 'watch', tools: ['WebSearch'] } });
  await until(missionDone(store, job));
  const look = engine.runJob('look', 'look', { cwd: 'C:\\y', extraArgs: ['--tools', 'Read'] });
  await until(missionDone(store, look));
  assert.equal(engine.continueLast('more'), job);
  await until(() => fa.calls.length === 3);
  assert.deepEqual(fa.calls[2].extraArgs, ['--tools', 'WebSearch']);
  assert.equal(fa.calls[2].env.OLLIE_ONLY_TOOLS, 'WebSearch');
  assert.equal(fa.calls[2].sessionId, 's-1'); // the scout job's session
});

test('an approval with no session id (MCP permission tool) attaches to the only live task', async () => {
  const { fa, engine, store } = setup({ script: () => ({ delay: Infinity }) });
  engine.submit('one', 'bar');
  await until(() => fa.running === 1);
  const p = engine.requestApproval({ sessionId: null, tool_name: 'Bash', tool_input: {}, category: 'auto-mode', reason: 'x' });
  const card = store.list('cards')[0];
  assert.equal(store.get('tasks', card.taskId).status, 'needs_you');
  engine.answerCard(card.id, true);
  assert.equal(await p, true);
  engine.stop('all');
});

test('Always only remembers the five risky categories', async () => {
  const { engine, store } = setup();
  const p = engine.requestApproval({ sessionId: 'x', tool_name: 'Bash', tool_input: {}, category: 'auto-mode', reason: 'r' });
  engine.answerCard(store.list('cards')[0].id, true, true);
  assert.equal(await p, true);
  assert.deepEqual(store.getSettings().alwaysAllow, []);
  // A stale non-risky entry (or a null category) never auto-allows.
  store.setSettings({ alwaysAllow: ['auto-mode', null] });
  engine.requestApproval({ sessionId: 'x', tool_name: 'Bash', tool_input: {}, category: 'auto-mode', reason: 'r' });
  engine.requestApproval({ sessionId: 'x', tool_name: 'Bash', tool_input: {}, category: null, reason: 'r' });
  const left = store.list('cards', (c) => c.status === 'pending');
  assert.equal(left.length, 2);
  left.forEach((c) => engine.answerCard(c.id, false));
});

test('requestApproval calls onCard with the new card id; timeout is 12 h minus 60 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, store } = setup();
  let got;
  const p = engine.requestApproval({ sessionId: 'n', tool_name: 'Bash', tool_input: {}, category: 'payment', reason: 'pay' }, { onCard: (id) => { got = id; } });
  assert.equal(got, store.list('cards')[0].id);
  t.mock.timers.tick(12 * 3600 * 1000 - 60000);
  assert.equal(await p, false);
});

test('no-session approval stays unpinned while a planner runs', async () => {
  const store = newStore();
  const fa = fakeAgent(() => ({ delay: Infinity }));
  let release;
  const planMission = async (text) => { if (text === 'second') await new Promise((r) => { release = r; }); return [{ key: 't', title: text }]; };
  const engine = createEngine({ store, runAgent: fa.run, planMission, agentFiles: {} });
  engine.submit('first', 'bar');
  await until(() => fa.running === 1);
  engine.submit('second', 'bar');
  await until(() => release);
  engine.requestApproval({ sessionId: null, tool_name: 'Bash', tool_input: {}, category: 'auto-mode', reason: 'x' });
  const card = store.list('cards')[0];
  assert.equal(card.taskId, null);
  engine.answerCard(card.id, false);
  release();
  engine.stop('all');
});

test('planner runs without tools and times out to one task', async () => {
  const fa = fakeAgent(() => ({ delay: Infinity }));
  const tasks = await planMission('slow plan', { runAgent: fa.run, cwd: 'C:\\p', agentFiles: {}, timeoutMs: 30 });
  assert.equal(tasks.length, 1);
  assert.equal(fa.running, 0); // stopped
  assert.deepEqual(fa.calls[0].extraArgs, ['--tools', '', '--strict-mcp-config']);
});

test('pause holds new tasks, running ones go on; resume starts them', async () => {
  const tasks = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B', deps: ['a'] }];
  const { fa, engine, store } = setup({ tasks, script: () => ({ delay: 30 }) });
  const id = engine.submit('p', 'bar');
  await until(() => fa.running === 1);
  engine.pause();
  assert.match(engine.statusText(), /Paused/);
  await until(() => store.list('tasks').find((t) => t.title === 'A').status === 'done');
  await sleep(50);
  assert.equal(fa.calls.length, 1);
  assert.equal(store.list('tasks').find((t) => t.title === 'B').status, 'planned');
  engine.resume();
  await until(missionDone(store, id));
  assert.equal(store.get('missions', id).status, 'done');
});

test('tokens are stored on the task and summed in usage', async () => {
  const store = newStore();
  const run = (opts) => ({ on: () => {}, stop: () => {}, done: Promise.resolve({ sessionId: 's', result: 'ok', isError: false, costUsd: 0.1, tokens: 1500 }) });
  const engine = createEngine({ store, runAgent: run, planMission: plan([{ key: 'a', title: 'A' }]), agentFiles: {} });
  const id = engine.submit('t', 'bar');
  await until(missionDone(store, id));
  assert.equal(store.list('tasks')[0].tokens, 1500);
  assert.equal(engine.usageToday().tokens, 1500);
});

test('runJob: one task with the fixed prompt and extraArgs, no planner', async () => {
  let planned = 0;
  const fa = fakeAgent();
  const store = newStore();
  const engine = createEngine({ store, runAgent: fa.run, planMission: async () => { planned++; return []; }, agentFiles: {} });
  const id = engine.runJob('Find 5 jobs. Reply with JSON.', 'scout', { title: 'Scout jobs', cwd: 'C:\\x', extraArgs: ['--disallowedTools', 'Bash'] });
  await until(missionDone(store, id));
  assert.equal(planned, 0);
  assert.equal(fa.calls.length, 1);
  assert.equal(fa.calls[0].prompt, 'Find 5 jobs. Reply with JSON.');
  assert.deepEqual(fa.calls[0].extraArgs, ['--disallowedTools', 'Bash']);
  const m = store.get('missions', id);
  assert.equal(m.source, 'scout');
  assert.equal(m.status, 'done');
  assert.equal(store.list('tasks')[0].title, 'Scout jobs');
});

test('runJob limits reach the agent as launch env (the hook reads them there); jobs without limits get none', async () => {
  const fa = fakeAgent();
  const store = newStore();
  const engine = createEngine({ store, runAgent: fa.run, planMission: plan([]), agentFiles: { env: { OLLIE_PORT: '1' } } });
  engine.runJob('scout', 'scout', { cwd: 'C:\\x', limits: { level: 'watch', tools: ['WebSearch', 'mcp__claude_ai_Indeed__*'] } });
  engine.runJob('build', 'upgrade', { cwd: 'C:\\x' });
  await until(() => fa.calls.length === 2);
  assert.deepEqual(fa.calls[0].env, { OLLIE_PORT: '1', OLLIE_MAX_LEVEL: 'watch', OLLIE_ONLY_TOOLS: 'WebSearch,mcp__claude_ai_Indeed__*' });
  assert.deepEqual(fa.calls[1].env, { OLLIE_PORT: '1' });
  assert.deepEqual(store.list('tasks').find((t) => t.prompt === 'scout').limits.level, 'watch'); // kept on the task, so a resume keeps it
});

test('model routing: the router picks per task, adds --model, stores and logs it; a job that names its own model keeps it (and is logged)', async () => {
  const fa = fakeAgent();
  const store = newStore();
  const picks = [];
  const engine = createEngine({ store, runAgent: fa.run, planMission: async () => [], agentFiles: {},
    pickModel: (t, m) => (m.source === 'scout' ? { id: 'sonnet', label: 'Claude Sonnet', why: 'web search' } : { id: 'haiku', label: 'Claude Haiku', why: 'quick' }),
    onModel: (e) => picks.push(e) });
  const a = engine.runJob('Find jobs', 'scout', { title: 'Scout jobs', extraArgs: ['--disallowedTools', 'Bash'] });
  await until(missionDone(store, a));
  assert.deepEqual(fa.calls[0].extraArgs, ['--disallowedTools', 'Bash', '--model', 'sonnet']);
  assert.equal(store.list('tasks')[0].model, 'sonnet');
  assert.deepEqual(picks.map((p) => [p.model, p.what]), [['sonnet', 'Scout jobs']]);
  const b = engine.runJob('x', 'upgrade', { title: 'Own', extraArgs: ['--model', 'opus'] });
  await until(missionDone(store, b));
  assert.deepEqual(fa.calls[1].extraArgs, ['--model', 'opus']);
  assert.deepEqual(picks.slice(1).map((p) => [p.model, p.what, p.why]), [['opus', 'Own', 'chosen by the job']]); // logged too
});
