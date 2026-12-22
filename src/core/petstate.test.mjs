import test from 'node:test';
import assert from 'node:assert/strict';
import { derivePetState } from './petstate.mjs';

const now = 1_000_000_000;
const base = { tasks: [], cards: [], missions: [], now, idleSec: 0, looking: false, launching: false, hour: 12 };
const working = (activity, title = activity) => ({ id: activity, status: 'working', activity, title, startedAt: now - 5000 });
const s = (o) => derivePetState({ ...base, ...o });

test('error: a task failed in the last 60 s beats everything', () => {
  const r = s({ tasks: [working('coding'), { status: 'failed', endedAt: now - 30_000 }], cards: [{ status: 'pending' }], looking: true });
  assert.equal(r.state, 'error');
  // an old failure no longer counts
  assert.equal(s({ tasks: [{ status: 'failed', endedAt: now - 61_000 }] }).state, 'idle');
});

test('waiting: pending cards', () => {
  assert.equal(s({ cards: [{ status: 'pending' }], looking: true }).state, 'waiting');
  assert.equal(s({ cards: [{ status: 'allowed' }] }).state, 'idle');
});

test('looking beats launching', () => {
  assert.equal(s({ looking: true, launching: true }).state, 'looking');
});

test('launching beats celebrating', () => {
  assert.equal(s({ launching: true, missions: [{ status: 'done', endedAt: now - 1000 }] }).state, 'launching');
});

test('celebrating: a mission done in the last 10 s (falls back to its tasks endedAt)', () => {
  assert.equal(s({ missions: [{ status: 'done', endedAt: now - 5000 }], tasks: [working('coding')] }).state, 'celebrating');
  const m = { id: 'm1', status: 'done' };
  assert.equal(s({ missions: [m], tasks: [{ missionId: 'm1', status: 'done', endedAt: now - 2000 }] }).state, 'celebrating');
  assert.equal(s({ missions: [{ status: 'done', endedAt: now - 11_000 }] }).state, 'idle');
});

test('top working activity: rendering > coding > researching > thinking, with count and bubble', () => {
  const r = s({ tasks: [working('researching', 'Read docs'), working('coding', 'Write code'), working('thinking', 'Plan')] });
  assert.deepEqual(r, { state: 'coding', count: 3, bubble: 'Write code' });
  assert.equal(s({ tasks: [working('coding'), working('rendering')] }).state, 'rendering');
  assert.equal(s({ tasks: [working('thinking'), working('researching')] }).state, 'researching');
  assert.equal(s({ tasks: [working(undefined, 'Plan')] }).state, 'thinking');
});

test('sleeping: no work and late at night', () => {
  assert.equal(s({ hour: 3 }).state, 'sleeping');
  assert.equal(s({ hour: 3, tasks: [working('coding')] }).state, 'coding');
});

test('sleeping: no work and idle 30 min', () => {
  assert.equal(s({ idleSec: 1800 }).state, 'sleeping');
  assert.equal(s({ idleSec: 1799 }).state, 'idle');
});

test('idle: nothing going on, empty bubble', () => {
  assert.deepEqual(s({}), { state: 'idle', count: 0, bubble: '' });
});

// ---- v2: mood, nag, reaction ----
import { MOODS, REACTIONS } from './petstate.mjs';
const nag2 = { level: 2, text: 'You promised the CV by 5' };

test('nagging: nag level >= 2 sits after waiting and before looking, bubble = nag text', () => {
  assert.equal(s({ nag: nag2, tasks: [{ status: 'failed', endedAt: now - 1000 }] }).state, 'error');
  assert.equal(s({ nag: nag2, cards: [{ status: 'pending' }] }).state, 'waiting');
  const r = s({ nag: nag2, looking: true, launching: true, tasks: [working('coding', 'Write code')] });
  assert.equal(r.state, 'nagging');
  assert.equal(r.bubble, nag2.text);
  assert.equal(s({ nag: { level: 5, text: 'x' } }).state, 'nagging');
});

test('nag level 1 is a bubble elsewhere, not a pet state', () => {
  assert.equal(s({ nag: { level: 1, text: 'soft' } }).state, 'idle');
  assert.equal(s({ nag: { level: 1, text: 'soft' }, looking: true }).state, 'looking');
});

test('mood and reaction are returned and normalised', () => {
  for (const m of MOODS) assert.equal(s({ mood: m }).mood, m);
  for (const r of REACTIONS) assert.equal(s({ reaction: r }).reaction, r);
  assert.deepEqual(s({ mood: 'evil', reaction: 'explode', nag: null }), { state: 'idle', count: 0, bubble: '', mood: 'content', reaction: null });
  assert.equal(s({ mood: '<script>', reaction: {} }).mood, 'content');
  assert.equal(s({ mood: 'proud', reaction: 7 }).reaction, null);
});

test('mood and reaction never change the state', () => {
  assert.equal(s({ mood: 'disappointed', reaction: 'disappointed' }).state, 'idle');
  assert.equal(s({ mood: 'fired_up', reaction: 'fired_up', hour: 3 }).state, 'sleeping');
});

test('no work: the bubble shows today\'s progress and the next task; work still wins', () => {
  assert.equal(s({ day: { done: 2, total: 5, top: 'Write the quarterly report' } }).bubble, '2/5 done · Next: Write the quarterly report');
  assert.equal(s({ day: { done: 5, total: 5, top: '' } }).bubble, '5/5 done');
  assert.equal(s({ day: { done: 0, total: 0 } }).bubble, '');
  assert.equal(s({ day: { done: 1, total: 2, top: 'x' }, tasks: [working('coding', 'Write code')] }).bubble, 'Write code');
});

test('the bubble leads with the Level when it is on', () => {
  assert.equal(s({ day: { done: 2, total: 5, top: 'x', level: 7 } }).bubble, 'Lv 7 · 2/5 done · Next: x');
  assert.equal(s({ day: { done: 0, total: 0, level: 7 } }).bubble, 'Lv 7');
});
