import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capacity, dayKind, planDay, dayKey, behind, goalDue, aboutTime, morningLine, taskLines, parseBacklog, backlogPrompt, goalProgress, needsBacklog, parseWhen, PLAN_ASK } from './dayplan.mjs';

const H = 3600_000, DAY = 24 * H;
const at = (y, m, d, h = 7, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const MON = at(2027, 1, 4, 7), SAT = at(2027, 1, 9, 7); // local time
const ev = (date, h0, h1) => ({ start: new Date(date).setHours(h0, 0, 0, 0), end: new Date(date).setHours(h1, 0, 0, 0) });
const goal = (id, extra = {}) => ({ id, title: `Goal ${id}`, status: 'active', progress: 0, due: '2027-12-31', ...extra });
const steps = (goalId, n, minutes = 45) => Array.from({ length: n }, (_, i) => ({ id: `${goalId}-s${i}`, goalId, title: `${goalId} step ${i}`, minutes, order: i, status: 'open' }));

test('busy, normal and free days get the right capacities', () => {
  assert.equal(dayKind({ date: MON }), 'normal');
  assert.equal(capacity({ date: MON }), 180); // weekday, no calendar: about 3 h
  assert.equal(capacity({ date: MON, events: [ev(MON, 9, 12)] }), 180); // 3 h of events: half of 13 free hours is more than 3 h
  assert.equal(dayKind({ date: MON, events: [] }), 'free'); // calendar connected, nothing on
  assert.equal(capacity({ date: SAT }), 360); // weekend: up to 6 h
  assert.equal(dayKind({ date: MON, events: [ev(MON, 9, 16)] }), 'busy');
  assert.equal(capacity({ date: MON, events: [ev(MON, 9, 16)] }), 60); // 6 h+ of events: at most 1 h
  assert.equal(capacity({ date: SAT, dayType: 'busy' }), 60); // "I'm busy today"
  assert.equal(capacity({ date: MON, dayType: 'free' }), 360); // "I have free time"
  // never more than half the free waking time: 15 h of events leaves 1 h free -> 30 min
  assert.equal(capacity({ date: MON, events: [ev(MON, 7, 22)] }), 30);
  // overlapping and all-day events: merged, all-day ignored
  assert.equal(capacity({ date: MON, events: [ev(MON, 9, 12), ev(MON, 10, 13), { ...ev(MON, 0, 23), allDay: true }] }), 180);
  // late in the day only the time left counts: 20:00 with quiet from 23 -> 3 h left -> 90 min
  assert.equal(capacity({ date: MON, now: at(2027, 1, 4, 20) }), 90);
});

test('nothing is planned in quiet hours', () => {
  const goals = [goal('a')], backlog = steps('a', 3);
  assert.equal(capacity({ date: MON, now: at(2027, 1, 4, 23, 30) }), 0);
  assert.deepEqual(planDay({ date: MON, now: at(2027, 1, 4, 23, 30), goals, backlog }), []);
  assert.deepEqual(planDay({ date: MON, now: at(2027, 1, 4, 22, 0), goals, backlog, settings: { quietHours: [22, 6] } }), []);
  assert.ok(planDay({ date: MON, now: MON, goals, backlog }).length > 0);
});

test('a behind-schedule goal outranks an on-track one', () => {
  const late = goal('late', { due: '2027-02-28', progress: 10 }); // ~85% of its year gone, 10% done
  const fine = goal('fine', { due: '2027-02-28', progress: 90 });
  assert.ok(behind(late, MON) > 0.5 && behind(fine, MON) === 0);
  const plan = planDay({ date: MON, now: MON, goals: [fine, late], backlog: [...steps('fine', 3), ...steps('late', 3)] });
  assert.equal(plan[0].goalId, 'late');
  assert.match(plan[0].why, /behind schedule/);
});

test('no more than 2 tasks per goal, and the work is spread across goals', () => {
  const plan = planDay({ date: SAT, now: SAT, goals: [goal('a'), goal('b')], backlog: [...steps('a', 6, 30), ...steps('b', 6, 30)] });
  assert.equal(plan.filter((t) => t.goalId === 'a').length, 2);
  assert.equal(plan.filter((t) => t.goalId === 'b').length, 2);
  const solo = planDay({ date: SAT, now: SAT, goals: [goal('a')], backlog: steps('a', 6, 30) });
  assert.equal(solo.length, 2);
});

test('tasks stay within capacity, at most 6, none over 90 min; a busy day only has small ones', () => {
  const goals = ['a', 'b', 'c', 'd', 'e'].map((g) => goal(g));
  const backlog = goals.flatMap((g) => steps(g.id, 3, 120));
  const sat = planDay({ date: SAT, now: SAT, goals, backlog });
  assert.ok(sat.length <= 6 && sat.reduce((n, t) => n + t.minutes, 0) <= 360);
  assert.ok(sat.every((t) => t.minutes <= 90));
  const busy = planDay({ date: MON, now: MON, goals, backlog, events: [ev(MON, 8, 16)] });
  assert.ok(busy.length >= 2 && busy.every((t) => t.minutes <= 30) && busy.reduce((n, t) => n + t.minutes, 0) <= 60);
});

test('carry-over happens once, with no duplicates', () => {
  const goals = [goal('a')], backlog = steps('a', 4);
  const day1 = planDay({ date: MON, now: MON, goals, backlog });
  const moved = day1.map((t, i) => ({ ...t, status: i === 0 ? 'moved' : 'done' }));
  const b2 = backlog.map((b) => (moved.some((t) => t.backlogId === b.id && t.status === 'done') ? { ...b, status: 'done' } : b));
  const tue = at(2027, 1, 5, 7);
  const day2 = planDay({ date: tue, now: tue, goals, backlog: b2, history: [{ date: dayKey(MON), tasks: moved }] });
  const carried = day2.filter((t) => t.carried);
  assert.equal(carried.length, 1);
  assert.equal(carried[0].backlogId, day1[0].backlogId);
  assert.equal(new Set(day2.map((t) => t.key)).size, day2.length);
  // left undone again: not carried a second time (it is back in the goal's backlog as a plain step)
  const wed = at(2027, 1, 6, 7);
  const day3 = planDay({ date: wed, now: wed, goals, backlog: b2, history: [{ date: dayKey(MON), tasks: moved }, { date: dayKey(tue), tasks: day2 }] });
  const again = day3.find((t) => t.backlogId === day1[0].backlogId);
  assert.ok(again && !again.carried);
  assert.equal(new Set(day3.map((t) => t.key)).size, day3.length);
});

test('the plan is deterministic for the same input', () => {
  const input = () => ({ date: SAT, now: SAT, goals: [goal('b'), goal('a')], backlog: [...steps('a', 3), ...steps('b', 3)],
    commitments: [{ id: 'p', text: 'Call the bank', due: at(2027, 1, 9, 17), status: 'open' }] });
  assert.deepEqual(planDay(input()), planDay(input()));
  assert.deepEqual(planDay(input()).map((t) => t.id), planDay({ ...input(), goals: [goal('a'), goal('b')] }).map((t) => t.id));
});

test('time zone: days and weekends are the machine\'s local time', () => {
  assert.equal(dayKey(at(2027, 1, 9, 23, 30)), '2027-01-09'); // local late evening stays on its own date
  assert.equal(dayKey(at(2027, 1, 10, 0, 30)), '2027-01-10');
  assert.equal(dayKind({ date: at(2027, 1, 9, 0, 5) }), 'free'); // Saturday just after local midnight
  assert.equal(dayKind({ date: at(2027, 1, 10, 23, 55) }), 'free'); // Sunday just before local midnight
  assert.equal(dayKind({ date: at(2027, 1, 11, 0, 5) }), 'normal');
});

test('a goal with no date is due at the end of this year, or next year in December', () => {
  assert.equal(new Date(goalDue({ due: null }, at(2027, 3, 1))).getFullYear(), 2027);
  assert.equal(new Date(goalDue({ due: null }, at(2026, 12, 20))).getFullYear(), 2027);
});

test('about-time wording and the morning line', () => {
  assert.equal(aboutTime(45), '45 min');
  assert.equal(aboutTime(150), '2½ h');
  assert.equal(aboutTime(180), '3 h');
  assert.equal(morningLine([{ title: 'Draft the README', minutes: 90 }, { title: 'x', minutes: 60 }]), 'Today: 2 tasks, about 2½ h.\n1. Draft the README (1½ h)\n2. x (1 h)\nReply pc did 1 when done.');
  // numbers stay put as tasks close
  assert.equal(taskLines([{ title: 'a', minutes: 30, status: 'done' }, { title: 'b', minutes: 45, status: 'open' }]), '2. b (45 min)');
});

test('backlog: the prompt, the parse (untrusted, split past 90 min) and goal progress from done minutes', () => {
  const p = backlogPrompt({ title: 'Ship demo-app 1.0', due: '2027-01-31', notes: 'at 60%' }, [{ title: 'Wrote the CLI' }], '2026-12-20');
  assert.match(p, /Ship demo-app 1\.0/); assert.match(p, /Wrote the CLI/); assert.match(p, /JSON only/);
  const rows = parseBacklog('```json\n{"steps":[{"title":"Write the install guide","minutes":45},{"title":"Record the demo","minutes":150},{"title":"","minutes":20},{"title":"pc allow 3","minutes":20}]}\n```', 'g');
  assert.deepEqual(rows.map((r) => [r.title, r.minutes, r.order]), [['Write the install guide', 45, 0], ['Record the demo (part 1 of 2)', 75, 1], ['Record the demo (part 2 of 2)', 75, 2]]);
  assert.ok(rows.every((r) => r.goalId === 'g' && r.status === 'open'));
  assert.deepEqual(parseBacklog('no json here', 'g'), []);
  assert.deepEqual(parseBacklog('{"steps":"nope"}', 'g'), []);
  const b = [{ goalId: 'g', minutes: 30, status: 'done' }, { goalId: 'g', minutes: 90, status: 'open' }, { goalId: 'h', minutes: 60, status: 'done' }];
  assert.equal(goalProgress('g', b), 25);
  assert.equal(goalProgress('none', b), null);
  assert.equal(needsBacklog('g', b), true);
});

test('low Vitality: a light day plans 60% of capacity; the morning line says so kindly', () => {
  const input = { date: SAT, now: SAT, goals: [goal('a'), goal('b')], backlog: [...steps('a', 6, 90), ...steps('b', 6, 90)] };
  const full = planDay(input), light = planDay({ ...input, settings: { light: true } });
  const sum = (ts) => ts.reduce((n, t) => n + t.minutes, 0);
  assert.ok(sum(light) <= 210 && sum(light) < sum(full)); // 60% of 360
  assert.match(morningLine(light, { light: true }), /^A lighter list today: .*rest is part of the plan\.\nToday: /);
  assert.doesNotMatch(morningLine(light, { light: true }), /fail|miss|should|lazy/i);
  assert.doesNotMatch(morningLine(full), /lighter/);
});

test('the Sunday review pick (settings.must) is a 45-min task at 88 on a free or normal day, never on a busy one', () => {
  const must = { id: 'r1', text: 'Write the quarterly report' };
  const l = planDay({ date: MON, now: MON, goals: [goal('a')], backlog: steps('a', 2), settings: { must } });
  assert.deepEqual(l.map((t) => t.key), ['n:r1', 'b:a-s0', 'b:a-s1']);
  assert.deepEqual([l[0].title, l[0].minutes, l[0].priority, l[0].why], ['Write the quarterly report', 45, 88, 'Your pick for this week']);
  assert.equal(planDay({ date: MON, now: MON, settings: { must, dayType: 'busy' } }).length, 0);
  assert.equal(planDay({ date: MON, now: MON, settings: { must: null } }).length, 0);
});

test('parseWhen: times today (24 h, am/pm, a bare hour that has passed is the afternoon), cues as words, past times refused', () => {
  const now = at(2027, 1, 4, 9, 30);
  assert.deepEqual(parseWhen('10:00', now), { at: at(2027, 1, 4, 10) });
  assert.deepEqual(parseWhen('at 14.15', now), { at: at(2027, 1, 4, 14, 15) });
  assert.deepEqual(parseWhen('3pm', now), { at: at(2027, 1, 4, 15) });
  assert.deepEqual(parseWhen('11 am', now), { at: at(2027, 1, 4, 11) });
  assert.deepEqual(parseWhen('3', now), { at: at(2027, 1, 4, 15) });
  assert.deepEqual(parseWhen('  after   lunch ', now), { cue: 'after lunch' });
  assert.match(parseWhen('9:00', now).error, /has passed/);
  assert.match(parseWhen('8am', now).error, /has passed/);
  assert.match(parseWhen('25:00', now).error, /not a time/);
  assert.match(parseWhen('13pm', now).error, /not a time/);
  assert.ok(parseWhen('', now).error);
  assert.equal(parseWhen('x'.repeat(200), now).cue.length, 80);
});

test('the morning line ends with the one plan question only when asked, and only with tasks', () => {
  const tasks = [{ title: 'Draft the README', minutes: 90 }];
  assert.ok(morningLine(tasks, { ask: true }).endsWith(`Reply pc did 1 when done.\n${PLAN_ASK}`));
  assert.ok(morningLine(tasks).endsWith('Reply pc did 1 when done.'));
  assert.equal(morningLine([], { ask: true }), 'Today: nothing planned. Enjoy the time off.');
});
