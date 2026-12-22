import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldNudge, nudgeLine, ignored, planDue } from './nudge.mjs';

const at = (h, min = 0, d = 4) => new Date(2027, 0, d, h, min).getTime();
const MIN = 60000;

test('never in quiet hours, during a game, a focus block or full screen', () => {
  assert.deepEqual(shouldNudge({ now: at(10), kind: 'back' }), { ok: true, reason: 'ok' });
  assert.equal(shouldNudge({ now: at(23, 30), kind: 'back' }).reason, 'quiet');
  assert.equal(shouldNudge({ now: at(6, 59), kind: 'back' }).reason, 'quiet');
  assert.equal(shouldNudge({ now: at(21), kind: 'back', quietHours: [21, 6] }).reason, 'quiet');
  assert.equal(shouldNudge({ now: at(10), kind: 'game', gaming: true }).reason, 'gaming');
  assert.equal(shouldNudge({ now: at(10), kind: 'back', focus: true }).reason, 'focus');
  assert.equal(shouldNudge({ now: at(10), kind: 'back', fullscreen: true }).reason, 'fullscreen');
});

test('at most 3 a day; none after 2 ignored; same kind not within 2 h; a new day starts fresh', () => {
  const acted = (h, kind) => ({ at: at(h), kind, acted: true });
  assert.equal(shouldNudge({ now: at(15), kind: 'back', history: [acted(8, 'back'), acted(10, 'game'), acted(12, 'back')] }).reason, 'cap');
  assert.equal(shouldNudge({ now: at(15), kind: 'back', history: [{ at: at(8), kind: 'back' }, { at: at(11), kind: 'game' }] }).reason, 'ignored');
  // a nudge not yet 10 min old is not ignored yet
  assert.equal(shouldNudge({ now: at(11, 5), kind: 'back', history: [{ at: at(8), kind: 'back' }, { at: at(11), kind: 'game' }] }).ok, true);
  assert.equal(shouldNudge({ now: at(9, 59), kind: 'back', history: [acted(8, 'back')] }).reason, 'recent');
  assert.equal(shouldNudge({ now: at(9, 59), kind: 'game', history: [acted(8, 'back')] }).ok, true);
  assert.equal(shouldNudge({ now: at(10), kind: 'back', history: [acted(8, 'back')] }).ok, true);
  const full = [acted(8, 'back'), { at: at(10), kind: 'game' }, { at: at(12), kind: 'back' }];
  assert.equal(shouldNudge({ now: at(9, 0, 5), kind: 'back', history: full }).ok, true);
  assert.equal(ignored({ at: 0 }, 10 * MIN), true);
  assert.equal(ignored({ at: 0, acted: true }, 60 * MIN), false);
});

test('the bubble names the next open task, with progress once something is done', () => {
  assert.equal(nudgeLine([]), '');
  assert.equal(nudgeLine([{ title: 'a', status: 'done' }]), '');
  assert.equal(nudgeLine([{ title: 'Write the quarterly report', status: 'open' }, { title: 'b', status: 'open' }]), 'Next: Write the quarterly report');
  assert.equal(nudgeLine([{ title: 'a', status: 'done' }, { title: 'b', status: 'skipped' }, { title: 'c', status: 'open' }]), '1/3 done. Next: c');
});

test('planDue: from the planned time for 2 hours, once; the planned task, or the first open one; nothing with nothing open', () => {
  const tasks = [{ id: 'a', title: 'Write the quarterly report', status: 'open' }, { id: 'b', title: 'Write the README', status: 'open' }];
  const day = { tasks, plan: { taskId: 'a', at: at(10), cue: '', sent: false } };
  assert.equal(planDue(day, at(9, 59)), null);
  assert.deepEqual(planDue(day, at(10, 1)), { task: tasks[0], line: 'It’s 10:00: Write the quarterly report' });
  assert.equal(planDue(day, at(10, 40)).line, 'You planned 10:00: Write the quarterly report');
  assert.equal(planDue(day, at(12, 1)), null); // more than 2 h late
  assert.equal(planDue({ ...day, plan: { ...day.plan, sent: at(10) } }, at(10, 1)), null);
  assert.equal(planDue({ ...day, plan: { ...day.plan, at: null, cue: 'after lunch' } }, at(13)), null); // a cue is only shown
  assert.equal(planDue({ ...day, tasks: [{ ...tasks[0], status: 'done' }, tasks[1]] }, at(10, 1)).task.id, 'b');
  assert.equal(planDue({ ...day, tasks: tasks.map((t) => ({ ...t, status: 'done' })) }, at(10, 1)), null);
  assert.equal(planDue(null, at(10)), null);
});
