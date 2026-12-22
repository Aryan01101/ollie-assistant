import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createMind, ACTIONS, MOODS } from './mind.mjs';
import { config } from './config.mjs';

const SEEDS = [{ title: 'Ship demo-app 1.0', due: '2027-01-31' }, { title: 'Run a 10k', due: '2027-06-01' }, { title: 'Write the quarterly report' },
  { title: 'Learn to cook five dishes' }, { title: 'Read 12 books' }, { title: 'Save for a trip' }];

// replies: array of model outputs (string, object -> JSON, or Error -> throw), one per chat call.
function setup({ replies = [], canThink = () => true, away = false, seeds = SEEDS } = {}) {
  const store = createStore(mkdtempSync(join(tmpdir(), 'ollie-mind-')));
  const calls = { chat: [], nudge: [], scout: [], wish: [], react: [], submit: [], wa: [] };
  const sum = { open: 1, dueToday: 0, missedThisWeek: 0, doneThisWeek: 0 };
  const coach = { nudge: (text, o) => { calls.nudge.push([text, o]); return 'sent'; }, summary: () => ({ ...sum }) };
  const scout = { run: async (kind) => { calls.scout.push(kind); return { started: true }; }, summary: () => ({ newJobs: 0, newIdeas: 0, drafts: 0 }) };
  const upgrade = { addWish: (w) => { calls.wish.push(w); return { ...w, n: 1 }; }, summary: () => ({ queued: 0, ready: 0 }) };
  const engine = { statusText: () => 'Idle. Nothing running.', submit: (...a) => calls.submit.push(a), runJob: (...a) => calls.submit.push(a) };
  const chat = async (model, msgs, opts) => {
    calls.chat.push({ model, msgs, opts });
    const r = replies.shift();
    if (r instanceof Error) throw r;
    return typeof r === 'string' ? r : JSON.stringify(r ?? { thought: 'hm', mood: 'content', actions: [] });
  };
  const mind = createMind({ store, engine, chat, canThink, coach, scout, upgrade, identity: 'I am Ollie.', seeds,
    isAway: () => away, react: (k) => calls.react.push(k), waSend: (t) => calls.wa.push(t), tell: (t) => calls.wa.push(t), log: () => {} });
  return { store, mind, calls, sum };
}
const kinds = (store, k) => store.list('journal', (j) => j.kind === k);

test('seeds the configured goals once, never again (also after all are dropped)', () => {
  const { store, mind } = setup();
  mind.start(); mind.stop();
  const goals = store.list('goals');
  assert.equal(goals.length, 6);
  assert.ok(goals.every((g) => g.seed && g.status === 'active' && g.progress === 0));
  assert.equal(goals.find((g) => /demo-app/.test(g.title)).due, '2027-01-31');
  mind.start(); mind.stop();
  assert.equal(store.list('goals').length, 6);
  for (const g of goals) store.patch('goals', g.id, { status: 'dropped' });
  mind.start(); mind.stop();
  assert.equal(store.list('goals').length, 6);
});

test('no configured seeds: no goals are made', () => {
  const { store, mind } = setup({ seeds: [] });
  mind.start(); mind.stop();
  assert.equal(store.list('goals').length, 0);
});

test('ACTIONS is exactly the 5 allowlisted names: nothing starts a mission or sends a message', () => {
  assert.deepEqual(Object.keys(ACTIONS).sort(), ['goal_progress', 'note', 'nudge', 'scout', 'wish']);
  for (const n of Object.keys(ACTIONS)) assert.doesNotMatch(n, /mission|send|message|install|shell|submit|apply/);
  assert.deepEqual(MOODS, ['content', 'proud', 'fired_up', 'curious', 'worried', 'disappointed', 'sleepy']);
});

test('a valid beat runs allowlisted actions, journals the thought and sets the mood', async () => {
  const { store, mind, calls } = setup({ replies: [{ thought: 'Push demo-app.', mood: 'fired_up', actions: [
    { name: 'nudge', args: { text: 'demo-app today?', commitmentId: 'c1' } },
    { name: 'scout', args: { kind: 'jobs' } },
  ] }] });
  mind.start(); mind.stop();
  await mind.beat();
  assert.equal(calls.chat[0].model, config.models.local.chat);
  assert.deepEqual(calls.chat[0].opts, { think: false, format: 'json', timeoutMs: 90000, purpose: 'mind thinking' });
  assert.deepEqual(calls.nudge, [['demo-app today?', { commitmentId: 'c1', level: 1 }]]);
  assert.deepEqual(calls.scout, ['jobs']);
  assert.equal(kinds(store, 'thought').at(-1).text, 'Push demo-app.');
  assert.equal(kinds(store, 'action').filter((j) => j.action).length, 2);
  assert.equal(mind.mood(), 'fired_up');
});

test('unknown actions are refused and journaled; at most 2 run; bad args refused', async () => {
  const { store, mind, calls } = setup({ replies: [
    { thought: 't', mood: 'content', actions: [
      { name: 'mission', args: { text: 'rm -rf' } },
      { name: 'send', args: { text: 'hi boss' } },
      { name: 'shell', args: { cmd: 'whoami' } },
    ] },
    { thought: 't', mood: 'content', actions: [
      { name: 'note', args: { text: 'one' } }, { name: 'note', args: { text: 'two' } }, { name: 'note', args: { text: 'three' } },
    ] },
    { thought: 't', mood: 'content', actions: [
      { name: 'scout', args: { kind: 'linkedin' } }, { name: 'wish', args: { title: 'x'.repeat(301), why: 'y' } },
    ] },
    { thought: 't', mood: 'content', actions: [
      { name: 'nudge', args: { text: 'x', level: 5 } }, { name: 'goal_progress', args: { goalId: 'nope', progress: 50 } },
    ] },
  ] });
  mind.start(); mind.stop();
  await mind.beat();
  assert.deepEqual(kinds(store, 'refused').map((j) => j.action.name), ['mission', 'send', 'shell']);
  assert.equal(calls.submit.length + calls.wa.length, 0);
  await mind.beat();
  assert.deepEqual(kinds(store, 'action').filter((j) => j.action?.name === 'note').map((j) => j.action.args.text), ['one', 'two']);
  assert.equal(kinds(store, 'refused').at(-1).action.args.text, 'three');
  await mind.beat();
  assert.equal(calls.scout.length + calls.wish.length, 0);
  assert.equal(kinds(store, 'refused').length, 6);
  await mind.beat();
  assert.deepEqual(calls.nudge, [['x', { commitmentId: null, level: 1 }]]); // mind can never raise the level
  assert.equal(kinds(store, 'refused').length, 7);
});

test('goal_progress only notes: the mind cannot change the %', async () => {
  const reply = { thought: 't', mood: 'content', actions: [{ name: 'goal_progress', args: { goalId: '', progress: 250, note: 'shipped beta' } }] };
  const { store, mind } = setup({ replies: [reply] });
  mind.start(); mind.stop();
  const g = store.list('goals')[0];
  reply.actions[0].args.goalId = g.id;
  await mind.beat();
  assert.equal(store.get('goals', g.id).progress, 0);
  assert.equal(store.get('goals', g.id).notes, 'shipped beta');
});

test('mail stays out: the prompt holds only counts, and no scout/upgrade arg can carry mail text', async () => {
  const leak = (msgs) => msgs.map((m) => m.content).join('\n').includes('SECRET-SUBJECT-42');
  const { store, mind, calls } = setup();
  store.put('mail', { subject: 'SECRET-SUBJECT-42', from: 'boss@x.com', fromName: 'SECRET-SUBJECT-42', bodyPreview: 'SECRET-SUBJECT-42', summary: 'SECRET-SUBJECT-42', level: 'urgent' });
  store.put('mail', { subject: 'b', from: 'a@x.com', level: 'normal' });
  mind.start(); mind.stop();
  await mind.beat();
  const prompt = calls.chat.at(-1).msgs;
  assert.equal(leak(prompt), false);
  assert.match(prompt.map((m) => m.content).join('\n'), /"urgent":1/);
  assert.deepEqual(calls.wish, []);
  assert.ok(![...calls.scout, ...calls.wish.flatMap((w) => [w.title, w.why])].some((x) => String(x).includes('SECRET-SUBJECT-42')));
});

test('a model that echoes everything it sees still cannot put mail text in a wish', async () => {
  const store = createStore(mkdtempSync(join(tmpdir(), 'ollie-mind-')));
  store.put('mail', { subject: 'SECRET-SUBJECT-42', from: 'x@y.com', fromName: 'SECRET-SUBJECT-42', summary: 'SECRET-SUBJECT-42', level: 'urgent' });
  const wishes = [], scouts = [];
  const chat = async (_m, msgs) => {
    const all = msgs.map((m) => m.content).join('\n');
    const hit = all.match(/SECRET-SUBJECT-\d+/)?.[0] ?? 'nothing seen';
    return JSON.stringify({ thought: hit, mood: 'curious', actions: [{ name: 'wish', args: { title: hit, why: hit } }, { name: 'scout', args: { kind: 'ideas' } }] });
  };
  const mind = createMind({ store, engine: { statusText: () => 'Idle.' }, chat, canThink: () => true, identity: 'I am Ollie.', seeds: SEEDS,
    coach: { nudge: () => 'sent', summary: () => ({}) }, scout: { run: async (k) => { scouts.push(k); }, summary: () => ({}) },
    upgrade: { addWish: (w) => { wishes.push(w); return w; }, summary: () => ({}) }, react: () => {}, log: () => {} });
  mind.start(); mind.stop();
  await mind.beat();
  assert.deepEqual(wishes, [{ title: 'nothing seen', why: 'nothing seen', source: 'mind' }]);
  assert.deepEqual(scouts, ['ideas']);
});

test('canThink false: chat is never called and a skipped entry is written', async () => {
  const { store, mind, calls } = setup({ canThink: () => false });
  mind.start(); mind.stop();
  await mind.beat();
  assert.equal(calls.chat.length, 0);
  assert.equal(kinds(store, 'skipped').length, 1);
});

test('mind.enabled false skips; force still thinks', async () => {
  const { store, mind, calls } = setup();
  store.setSettings({ mind: { ...store.getSettings().mind, enabled: false } });
  mind.start(); mind.stop();
  await mind.beat();
  assert.equal(calls.chat.length, 0);
  await mind.beat({ force: true });
  assert.equal(calls.chat.length, 1);
});

test('a model error or bad JSON is skipped with no actions', async () => {
  const { store, mind, calls } = setup({ replies: [new Error('ollama down'), 'not json {', '{"thought": 5, "actions": "x"}'] });
  mind.start(); mind.stop();
  await mind.beat(); await mind.beat(); await mind.beat();
  assert.equal(kinds(store, 'skipped').length, 3);
  assert.equal(kinds(store, 'thought').length, 0);
  assert.equal(calls.nudge.length + calls.scout.length + calls.wish.length, 0);
});

test('nextDelay: 15 min present, 60 min away', () => {
  const { mind } = setup();
  assert.equal(mind.nextDelay({ away: false }), 15 * 60000);
  assert.equal(mind.nextDelay({ away: true }), 60 * 60000);
});

test('an invalid mood keeps the previous one; a done commitment gives proud + react; a miss gives disappointed', async () => {
  const { mind, calls, sum } = setup({ replies: [
    { thought: 'a', mood: 'worried', actions: [] },
    { thought: 'b', mood: 'ecstatic', actions: [] },
    { thought: 'c', mood: 'sleepy', actions: [] },
    { thought: 'd', mood: 'sleepy', actions: [] },
  ] });
  mind.start(); mind.stop();
  assert.equal(mind.mood(), 'content');
  await mind.beat();
  assert.equal(mind.mood(), 'worried');
  await mind.beat();
  assert.equal(mind.mood(), 'worried');
  sum.doneThisWeek = 1;
  await mind.beat();
  assert.equal(mind.mood(), 'proud');
  assert.deepEqual(calls.react, ['proud']);
  sum.missedThisWeek = 1;
  await mind.beat();
  assert.equal(mind.mood(), 'disappointed');
});

test('the journal is trimmed to 1000', async () => {
  const { store, mind } = setup();
  for (let i = 0; i < 1005; i++) store.put('journal', { at: i, kind: 'thought', text: `t${i}` });
  mind.start(); mind.stop();
  await mind.beat();
  const j = store.list('journal');
  assert.equal(j.length, 1000);
  assert.equal(j.at(-1).kind, 'thought');
});

test('snapshot, commands and handlers', async () => {
  const { store, mind } = setup({ replies: [{ thought: 'Ship it.', mood: 'proud', actions: [] }] });
  mind.start(); mind.stop();
  assert.match(await mind.command.run('goals', '', 'goals'), /demo-app/);
  assert.equal(await mind.command.run('status', '', 'status'), undefined);
  assert.match(await mind.command.run('think', '', 'think'), /Ship it\./);
  const s = mind.handlers.getMind();
  assert.equal(s.mood, 'proud');
  assert.equal(s.goals.length, 6);
  assert.ok(s.journal.length >= 2 && s.journal[0].at >= s.journal.at(-1).at);
  const g = mind.handlers.goalSave({ title: 'Learn Rust', due: '2027-06-30', progress: 400 });
  assert.equal(store.get('goals', g.id).progress, 100);
  mind.handlers.goalSave({ id: g.id, status: 'dropped' });
  assert.equal(store.get('goals', g.id).status, 'dropped');
  assert.equal(store.get('goals', g.id).title, 'Learn Rust');
  assert.throws(() => mind.handlers.goalSave({ title: '' }));
  assert.throws(() => mind.handlers.goalSave({ title: 'x', due: 'soon' }));
  assert.throws(() => mind.handlers.goalSave({ id: 'nope', title: 'x' }));
});
