import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createCoach } from './coach.mjs';
import { createDays } from './days.mjs';

const at = (y, m, d, h = 7, min = 0) => new Date(y, m - 1, d, h, min).getTime();
function setup({ t = at(2027, 1, 4, 7, 30), ask = null, calendar = null } = {}) {
  const store = createStore(mkdtempSync(join(tmpdir(), 'days-')));
  const clock = { t };
  const told = [];
  const coach = createCoach({ store, now: () => clock.t });
  const g = store.put('goals', { title: 'Ship demo-app 1.0', due: '2027-01-31', status: 'active', progress: 0, notes: '' });
  for (let i = 0; i < 5; i++) store.put('backlog', { goalId: g.id, title: `Step ${i}`, minutes: 30, order: i, status: 'open' });
  const days = createDays({ store, ask, tell: (x) => told.push(x), coach: () => coach, calendar, now: () => clock.t });
  return { store, clock, told, coach, days, g };
}

test('the first tick after quiet hours builds today once and sends the morning line; nothing in quiet hours', async () => {
  const s = setup({ t: at(2027, 1, 4, 2) });
  await s.days.tick();
  assert.equal(s.store.list('days').length, 0);
  assert.equal(s.told.length, 0);
  s.clock.t = at(2027, 1, 4, 7, 5);
  await s.days.tick(); await s.days.tick();
  assert.equal(s.store.list('days').length, 1);
  assert.equal(s.told.length, 1);
  assert.equal(s.told[0], 'Today: 2 tasks, about 1 h.\n1. Step 0 (30 min)\n2. Step 1 (30 min)\nReply pc did 1 when done.\nWhen will you start task 1? Reply pc when 10:00 or pc when after lunch.');
});

test('Done on a backlog step updates the goal progress from done minutes; Hold me to it makes a coach promise it completes', async () => {
  const s = setup();
  await s.days.tick();
  const [a, b] = s.store.list('days')[0].tasks;
  assert.match(s.days.action('hold', b.id), /^Promise #\d+: Step 1/);
  const p = s.store.list('commitments')[0];
  assert.equal(p.ref, `day:${b.id}`); assert.equal(p.goalId, s.g.id); assert.equal(p.status, 'open');
  assert.equal(s.days.action('done', a.id), 'Done. Nice.');
  assert.equal(s.store.get('goals', s.g.id).progress, 20); // 30 of 150 minutes
  assert.equal(s.days.action('done', a.id), null); // already done
  s.days.action('done', b.id);
  assert.equal(s.store.get('commitments', p.id).status, 'done');
  assert.equal(s.store.get('goals', s.g.id).progress, 40);
  assert.match(s.told.at(-1), /Want more\?/);
});

test('busy makes the rest lighter; free adds 1-3; Skip and Tomorrow close a task; Tomorrow carries it once', async () => {
  const s = setup({ t: at(2027, 1, 9, 8) }); // Saturday
  s.store.put('goals', { title: 'Paper', due: '2027-04-30', status: 'active', progress: 0 });
  await s.days.tick();
  const d0 = s.store.list('days')[0];
  assert.equal(d0.tasks.length, 3); // goal 1: two steps; goal 2: "pick the next step"
  s.days.action('tomorrow', d0.tasks[0].id);
  assert.match(s.days.action('busy'), /Lighter day/);
  const d1 = s.store.list('days')[0];
  assert.equal(d1.dayType, 'busy');
  assert.ok(d1.tasks.filter((x) => x.status === 'open').every((x) => x.minutes <= 30));
  assert.equal(d1.tasks[0].status, 'moved');
  assert.match(s.days.action('free'), /^(Added \d task|No room)/);
  s.clock.t = at(2027, 1, 10, 8);
  await s.days.tick();
  const sun = s.store.list('days').at(-1);
  assert.ok(sun.tasks.some((x) => x.carried && x.key === d0.tasks[0].key));
  assert.equal(new Set(sun.tasks.map((x) => x.key)).size, sun.tasks.length);
  assert.deepEqual(s.days.action('done', 'nope'), { error: 'That task is no longer on today’s list.' });
});

test('backlog refill: one lean Haiku job per goal per day, never in quiet hours, and it never sets the goal %', async () => {
  const asks = [];
  const ask = async (prompt, opts) => { asks.push(opts); return '{"steps":[{"title":"Write the release notes","minutes":45},{"title":"Tag v1.0","minutes":15}]}'; };
  const s = setup({ ask });
  const g2 = s.store.put('goals', { title: 'Paper', due: null, status: 'active', progress: 7 });
  await s.days.tick();
  await s.days.fillBacklog(); await s.days.fillBacklog();
  assert.deepEqual(asks, [{ kind: 'backlog' }]); // goal 1 already has 5 open steps
  assert.deepEqual(s.store.list('backlog', (b) => b.goalId === g2.id).map((b) => b.title), ['Write the release notes', 'Tag v1.0']);
  assert.equal(s.store.get('goals', g2.id).progress, 7);
  assert.ok(s.store.list('days')[0].tasks.some((x) => x.title === 'Write the release notes')); // untouched list refreshed
  const s2 = setup({ ask, t: at(2027, 1, 4, 23, 30) });
  s2.store.put('goals', { title: 'Other', status: 'active', progress: 0 });
  await s2.days.fillBacklog();
  assert.equal(asks.length, 1);
});

test('the evening report gets the day\'s count, once; with no coach report it goes on its own', async () => {
  const s = setup();
  await s.days.tick();
  const d = s.store.list('days')[0];
  s.days.action('done', d.tasks[0].id); s.days.action('skip', d.tasks[1].id);
  assert.equal(s.days.withReport('Something else'), 'Something else');
  assert.equal(s.days.withReport('Promised 1, done 1 today.'), "Promised 1, done 1 today.\nToday's tasks: done 1 of 2, skipped 1.");
  assert.equal(s.days.withReport('Promised 1, done 1 today.'), 'Promised 1, done 1 today.');
  const s2 = setup();
  await s2.days.tick();
  s2.clock.t = at(2027, 1, 4, 21, 1);
  s2.store.setSettings({ coach: { ...s2.store.getSettings().coach, reportedOn: new Date(s2.clock.t).toDateString() } }); // coach ran, sent nothing
  await s2.days.tick(); await s2.days.tick();
  assert.deepEqual(s2.told.filter((x) => /Today's tasks/.test(x)), ["Today's tasks: done 0 of 2, skipped 0, 2 left."]);
});

test('a connected calendar sets the day: 6 h of meetings makes it a busy day; the week view has 7 days', async () => {
  const t = at(2027, 1, 4, 7, 30);
  const calendar = { isSignedIn: async () => true, events: async () => [{ start: at(2027, 1, 4, 9), end: at(2027, 1, 4, 16), allDay: false }] };
  const s = setup({ t, calendar });
  await s.days.tick();
  const v = s.days.handlers.getDayPlan();
  assert.equal(v.kind, 'busy'); assert.equal(v.capacity, 60); assert.equal(v.calendar, true);
  assert.equal(v.week.length, 7);
  assert.equal(v.week[5].kind, 'free'); // Saturday
  assert.ok(v.week.every((w) => w.minutes <= 360));
});

test('the week view moves through a goal: steps shown on one day are not repeated as the next day\'s first task', async () => {
  const s = setup();
  await s.days.tick();
  const tops = s.days.week().map((d) => d.top);
  assert.equal(tops[0], 'Step 0');
  assert.equal(tops[1], 'Step 2');
  assert.equal(tops[2], 'Step 4');
});

test('pc today / did / skip / later / busy / free act on the day by reply; pc done stays the coach\'s', async () => {
  const s = setup({ t: at(2027, 1, 9, 8) }); // Saturday
  s.coach.add({ text: 'Call the bank', due: at(2027, 1, 9, 18), source: 'user' });
  const run = (c) => { const [v, ...r] = c.split(' '); return s.days.command.run(v, r.join(' ')); };
  assert.equal(run('today'), 'Nothing planned for today.');
  await s.days.tick();
  const d = s.store.list('days')[0];
  assert.ok(d.tasks.some((x) => x.commitmentId));
  assert.match(run('today'), /^Today \(free day\): 3 of 3 left, about 1½ h\.\n1\. Call the bank \(30 min\)\n2\. Step 0 \(30 min\)\n3\. Step 1 \(30 min\)\nReply pc did <n> when done\.$/);
  assert.equal(run('did 2'), 'Done. Nice.');
  assert.equal(s.store.list('days')[0].tasks[1].status, 'done');
  assert.equal(run('did 2'), 'Task 2 is already closed.');
  assert.equal(run('skip 1'), 'Skipped for today.');
  assert.equal(run('later 3'), 'Moved to tomorrow.');
  assert.equal(run('did 9'), 'No task 9 today. Send pc today for the list.');
  assert.match(run('today'), /^All of today’s tasks are done/);
  assert.equal(run('done 1'), undefined);
  assert.equal(run('did'), undefined);
  assert.match(run('busy'), /^Lighter day/);
  assert.match(run('free'), /^(Added \d task|No room)/);
  assert.match(s.days.command.help, /pc did <n>/);
});

test('motivation switches: no morning message, no daily list when turned off', async () => {
  const s = setup();
  s.store.setSettings({ motivation: { morning: false } });
  await s.days.tick();
  assert.equal(s.told.length, 0);
  assert.ok(s.store.list('days')[0].tasks.length);
  const off = setup();
  off.store.setSettings({ motivation: { dailyList: false } });
  await off.days.tick();
  assert.equal(off.store.list('days').length, 0);
});

test('low Vitality (3 late nights in two weeks) builds a lighter day and says so; a rested owner gets the normal day', async () => {
  const s = setup({ t: at(2027, 1, 9, 7, 30) }); // Saturday: up to 6 h
  const normal = s.days.build();
  for (const d of [5, 6, 7]) s.store.put('focus', { status: 'ended', startAt: at(2027, 1, d, 23, 30), endAt: at(2027, 1, d + 1, 0, 30) });
  const light = s.days.build();
  assert.equal(normal.light, false);
  assert.equal(light.light, true);
  assert.match(s.told.at(-1), /^A lighter list today/);
  assert.doesNotMatch(s.told[0], /lighter/);
  assert.ok(light.tasks.reduce((n, t) => n + t.minutes, 0) <= 0.6 * 360);
});

test('pc when: a time is stored for the first open task (refused if past or in quiet hours), a cue is kept as words', async () => {
  const s = setup({ t: at(2027, 1, 4, 9) });
  assert.equal(s.days.command.run('when', '10:00'), 'Nothing open today.');
  await s.days.tick();
  const d = () => s.store.list('days')[0];
  assert.equal(s.days.command.run('when', '10:00'), 'Planned: Step 0 at 10:00. I\'ll remind you then.');
  assert.deepEqual(d().plan, { taskId: d().tasks[0].id, at: at(2027, 1, 4, 10), cue: '', sent: false });
  assert.match(s.days.command.run('when', '8:00'), /has passed/);
  assert.match(s.days.command.run('when', '23:30'), /quiet hours/);
  assert.equal(s.days.command.run('when', 'after lunch'), 'Noted: Step 0, after lunch.');
  assert.deepEqual([d().plan.at, d().plan.cue], [null, 'after lunch']);
  s.days.command.run('did', '1');
  s.days.command.run('when', '11');
  assert.equal(d().plan.taskId, d().tasks[1].id); // the first open one
  assert.match(s.days.command.help, /pc when/);
});

test('pc next: kept on the Sunday review, planned on the next free or normal day at 88, once; the week view shows it once', async () => {
  const s = setup({ t: at(2027, 1, 10, 21) }); // Sunday evening
  s.store.put('reviews', { date: '2027-01-10', at: s.clock.t, via: 'pet' });
  assert.match(s.days.command.run('next'), /^Reply pc next/);
  assert.equal(s.days.command.run('next', '  Book   the venue '), 'Noted: Book the venue. It goes on the next free or normal day\'s list.');
  assert.equal(s.store.list('reviews').length, 1);
  assert.equal(s.days.command.run('next'), 'Next week includes: Book the venue.');
  s.store.patch('goals', s.g.id, { status: 'done' }); // so the pick is each day's top task when it is planned
  const wk = s.days.week();
  assert.equal(wk.filter((w) => w.top === 'Book the venue').length, 1); // Monday's projection, not every day
  s.clock.t = at(2027, 1, 11, 8); // Monday
  const mon = s.days.build();
  const t = mon.tasks.find((x) => x.key.startsWith('n:'));
  assert.deepEqual([t.title, t.priority, t.minutes], ['Book the venue', 88, 45]);
  assert.equal(s.store.list('reviews')[0].placedOn, '2027-01-11');
  s.clock.t = at(2027, 1, 12, 8);
  assert.ok(!s.days.build().tasks.some((x) => x.key.startsWith('n:') && !x.carried)); // planned once; an open one carries over as usual
  // a pick with no review this week gets its own row
  s.clock.t = at(2027, 1, 20, 9);
  s.days.command.run('next', 'Record the demo');
  assert.equal(s.store.list('reviews').at(-1).via, 'reply');
});

test('the plan question follows its switch', async () => {
  const on = setup();
  await on.days.tick();
  assert.match(on.told[0], /pc when/);
  const off = setup();
  off.store.setSettings({ motivation: { plan: false } });
  await off.days.tick();
  assert.doesNotMatch(off.told[0], /pc when/);
});
