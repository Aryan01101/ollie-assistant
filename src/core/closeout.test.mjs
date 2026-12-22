import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeoutDue, closeoutLine, xpToday, reviewDue, reviewLines, REVIEW_ASK } from './closeout.mjs';
import { dayKey } from './dayplan.mjs';

const at = (h, m = 0) => new Date(2027, 0, 6, h, m).getTime();

test('close-out: from the report hour, once a day, never in quiet hours; away goes by message, gaming and pause wait', () => {
  assert.equal(closeoutDue({ now: at(20, 59) }), null);
  assert.equal(closeoutDue({ now: at(21) }), 'pet');
  assert.equal(closeoutDue({ now: at(22, 30), reportHour: 21 }), 'pet');
  assert.equal(closeoutDue({ now: at(23, 10) }), null);
  assert.equal(closeoutDue({ now: at(21), lastDate: dayKey(at(21)) }), null);
  assert.equal(closeoutDue({ now: at(21), lastDate: dayKey(at(21) - 864e5) }), 'pet');
  assert.equal(closeoutDue({ now: at(21), away: true }), 'tell');
  assert.equal(closeoutDue({ now: at(21), gaming: true }), null);
  assert.equal(closeoutDue({ now: at(21), paused: true, away: true }), null);
  assert.equal(closeoutDue({ now: at(19), reportHour: 19 }), 'pet');
});

test('close-out line: done count, XP, streak and tomorrow; positive words only; switches drop parts', () => {
  const tasks = [{ status: 'done' }, { status: 'done' }, { status: 'skipped' }, { status: 'open' }];
  assert.equal(closeoutLine({ tasks, xp: 95, week: { streak: 2, activeDays: 4 }, tomorrow: 'Write the quarterly report' }),
    'Day closed: 2 tasks done, +95 XP. Streak: 2 weeks. Tomorrow starts with: Write the quarterly report.');
  assert.equal(closeoutLine({ tasks: [{ status: 'done' }], week: { streak: 0, activeDays: 1 } }), 'Day closed: 1 task done. 1 active day this week.');
  assert.equal(closeoutLine({ tasks, xp: 95, week: { streak: 2 }, show: { xp: false, streak: false } }), 'Day closed: 2 tasks done.');
  const none = closeoutLine({ tasks: [{ status: 'skipped' }], xp: 0, week: { streak: 0, activeDays: 0 } });
  assert.equal(none, 'Day closed.');
  assert.doesNotMatch(none, /miss|fail|broke|lost|0 /i);
});

test('xpToday counts only today, after the daily cap', () => {
  const now = at(21);
  const days = [
    { date: dayKey(now), tasks: [{ status: 'done', minutes: 45, at: at(10) }, { status: 'open', minutes: 30 }] },
    { date: dayKey(now - 864e5), tasks: [{ status: 'done', minutes: 60, at: now - 864e5 }] },
  ];
  assert.equal(xpToday({ days }, { now }), 45);
  assert.equal(xpToday({ days: [] }, { now }), 0);
  const huge = [{ date: dayKey(now), tasks: [{ status: 'done', minutes: 5000, at: at(10) }] }];
  assert.ok(xpToday({ days: huge }, { now }) < 5000);
});

const sun = (h, m = 0) => new Date(2027, 0, 10, h, m).getTime(); // Sunday
test('Sunday review: Sundays only, from the report hour, once (by date), same routes as the close-out', () => {
  assert.equal(reviewDue({ now: at(21) }), null); // Wednesday
  assert.equal(reviewDue({ now: sun(20) }), null);
  assert.equal(reviewDue({ now: sun(21) }), 'pet');
  assert.equal(reviewDue({ now: sun(21), away: true }), 'tell');
  assert.equal(reviewDue({ now: sun(21), gaming: true }), null);
  assert.equal(reviewDue({ now: sun(21), lastDate: dayKey(sun(21)) }), null);
  assert.equal(reviewDue({ now: sun(23, 30) }), null);
});

test('Sunday review lines: the week in numbers, bosses, the question; positive only', () => {
  const now = sun(21);
  const days = [
    { date: '2027-01-04', tasks: [{ status: 'done', minutes: 45, at: new Date(2027, 0, 4, 10).getTime() }, { status: 'skipped', minutes: 30 }] },
    { date: '2027-01-08', tasks: [{ status: 'done', minutes: 90, at: new Date(2027, 0, 8, 10).getTime() }, { status: 'done', minutes: 60, backlogId: 'b1', goalId: 'g', at: new Date(2027, 0, 8, 15).getTime() }] },
    { date: '2027-01-02', tasks: [{ status: 'done', minutes: 600, at: new Date(2027, 0, 2, 10).getTime() }] }, // last week
  ];
  const goals = [{ id: 'g', title: 'Ship demo-app 1.0', status: 'active' }];
  const backlog = [{ id: 'b1', goalId: 'g', minutes: 60, status: 'done', doneAt: new Date(2027, 0, 8, 15).getTime() }, { id: 'b2', goalId: 'g', minutes: 60, status: 'open' }];
  const claims = [{ at: new Date(2027, 0, 9).getTime(), tier: 'minor', verified: 'evidence', kind: 'post' }];
  const l = reviewLines({ days, goals, backlog, claims }, { now });
  assert.equal(l[0], 'Week in review: 3 tasks done, +445 XP, Level 4 → 6, 1 claim.'); // 600 XP last week: Level 4
  assert.equal(l[1], 'Ship demo-app 1.0: 1 h of HP down, 50% left.');
  assert.equal(l.at(-1), REVIEW_ASK);
  const quiet = reviewLines({ days: [] }, { now, show: { xp: false, bosses: false } });
  assert.deepEqual(quiet, ['Week in review: a quiet week, and that’s allowed.', REVIEW_ASK]);
  for (const x of [...l, ...quiet]) assert.doesNotMatch(x, /miss|fail|broke|lost|behind/i);
  assert.doesNotMatch(reviewLines({ days, goals, backlog, claims }, { now, show: { xp: false } })[0], /XP/);
});
