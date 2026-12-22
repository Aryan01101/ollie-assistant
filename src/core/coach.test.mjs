import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createCoach, parseDue, ladderStep } from './coach.mjs';
import { createStop } from './stop.mjs';

const MIN = 60000, H = 60 * MIN, DAY = 24 * H;
// Wednesday 16 Dec 2026, 10:00 local.
const T0 = new Date(2026, 11, 16, 10, 0).getTime();
const local = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();

function setup({ away = false, procs: list = [], coach: cfg = {} } = {}) {
  const store = createStore(mkdtempSync(join(tmpdir(), 'ollie-coach-')));
  store.setSettings({ coach: { ...store.getSettings().coach, ...cfg } });
  const calls = { petSay: [], notify: [], waSend: [], tell: [], react: [], kill: [] };
  let t = T0;
  const procs = { listProcesses: async () => list, kill: async (pid) => { calls.kill.push(pid); return true; } };
  const coach = createCoach({
    store, now: () => t, isAway: () => away, procs, log: () => {},
    petSay: (x) => calls.petSay.push(x), notify: (x) => calls.notify.push(x), waSend: (x) => calls.waSend.push(x),
    tell: (x, o) => calls.tell.push([x, o]), react: (k) => calls.react.push(k),
  });
  return { store, coach, calls, at: (ms) => { t = ms; }, advance: (ms) => { t += ms; } };
}

test('parseDue table', () => {
  const rows = [
    ['today', local(16, 21)], ['tonight', local(16, 21)], ['Tomorrow', local(17, 17)],
    ['friday', local(18, 17)], ['wednesday', local(23, 17)], ['in 30 min', T0 + 30 * MIN], ['in 2 h', T0 + 2 * H],
    ['in 3 days', T0 + 3 * DAY], ['at 5pm', local(16, 17)], ['at 9', local(17, 9)], ['at 14:30', local(16, 14, 30)],
    ['2027-01-31', new Date(2027, 0, 31, 17).getTime()],
    ['someday', null], ['', null], ['2027-02-30', null], ['at 25', null], ['in x h', null], ['at 5pm and', null],
  ];
  for (const [s, want] of rows) assert.equal(parseDue(s, T0), want, s);
});

test('ladderStep: thresholds, one step at a time, 15 min spacing', () => {
  const due = T0;
  const c = (level, lastNudgeAt = 0) => ({ status: 'open', due, level, lastNudgeAt });
  assert.equal(ladderStep(c(0), due - 121 * MIN), 0);
  assert.equal(ladderStep(c(0), due - 120 * MIN), 1);
  assert.equal(ladderStep(c(1), due - 1 * MIN), 0);
  assert.equal(ladderStep(c(1), due), 2);
  assert.equal(ladderStep(c(2), due + 30 * MIN), 3);
  assert.equal(ladderStep(c(3), due + 120 * MIN), 4);
  assert.equal(ladderStep(c(4), due + 240 * MIN), 5);
  assert.equal(ladderStep(c(5), due + 999 * MIN), 0);
  assert.equal(ladderStep(c(0), due + 999 * MIN), 1, 'only rises one step per call');
  assert.equal(ladderStep(c(1, due + 990 * MIN), due + 999 * MIN), 0, 'under 15 min since the last nudge');
  assert.equal(ladderStep(c(1, due + 984 * MIN), due + 999 * MIN), 2);
  assert.equal(ladderStep({ ...c(0), status: 'done' }, due), 0);
});

test('ladderStep: quiet and standing down give 0; away jumps to L4 once its time comes', () => {
  const c = { status: 'open', due: T0, level: 0, lastNudgeAt: 0 };
  assert.equal(ladderStep(c, T0 + 300 * MIN, { quiet: true }), 0);
  assert.equal(ladderStep(c, T0 + 300 * MIN, { standingDown: true }), 0);
  assert.equal(ladderStep(c, T0 + 60 * MIN, { away: true }), 0);
  assert.equal(ladderStep(c, T0 + 120 * MIN, { away: true }), 4);
  assert.equal(ladderStep({ ...c, level: 4 }, T0 + 240 * MIN, { away: true }), 5);
});

test('tick walks the ladder: bubble, nag, notify + card, WhatsApp, focus block', async () => {
  const s = setup();
  const c = s.coach.add({ text: 'Ship demo-app beta', due: T0 + 2 * H, source: 'user' });
  s.coach.tick();
  assert.equal(s.calls.petSay.length, 1);
  assert.equal(s.coach.nag(), null);
  s.advance(2 * H); s.coach.tick();
  assert.equal(s.coach.nag().level, 2);
  s.advance(30 * MIN); s.coach.tick();
  assert.equal(s.calls.notify.length, 1);
  assert.equal(s.store.get('commitments', c.id).level, 3);
  s.advance(90 * MIN); s.coach.tick();
  assert.equal(s.calls.waSend.length, 1);
  assert.match(s.calls.waSend[0], /#\d+ Ship demo-app beta/);
  s.advance(2 * H); s.coach.tick();
  const f = s.store.list('focus').at(-1);
  assert.equal(f.status, 'active');
  assert.equal(f.commitmentId, c.id);
  assert.ok(s.calls.react.includes('fired_up'));
});

test('quiet hours: tick does nothing, nag is null, nudge says quiet', () => {
  const s = setup();
  s.coach.add({ text: 'x', due: T0, source: 'user' });
  s.at(local(16, 23, 30));
  s.coach.tick();
  assert.deepEqual([s.calls.petSay, s.calls.notify, s.calls.waSend].flat(), []);
  assert.equal(s.coach.nag(), null);
  assert.equal(s.coach.nudge('hi'), 'quiet');
});

test('away skips L1-L3 and goes straight to WhatsApp', () => {
  const s = setup({ away: true });
  s.coach.add({ text: 'Write the paper outline', due: T0, source: 'user' });
  s.coach.tick();
  s.advance(60 * MIN); s.coach.tick();
  assert.deepEqual([s.calls.petSay, s.calls.notify, s.calls.waSend].flat(), []);
  s.advance(60 * MIN); s.coach.tick();
  assert.equal(s.calls.waSend.length, 1);
});

test('standing down: tick, nudge, nag, focus and kill loop are all no-ops', async () => {
  const s = setup({ procs: [{ pid: 900, name: 'Shooter-Win64-Shipping.exe', path: '' }] });
  s.coach.add({ text: 'x', due: T0 - 3 * H, source: 'user' });
  s.coach.startFocus(30, 'test');
  assert.match(s.coach.stopCheck('ollie stand down'), /Standing down/);
  assert.equal(s.coach.standingDown(), true);
  assert.equal(s.store.list('focus').at(-1).status, 'cancelled');
  s.coach.tick();
  assert.deepEqual([s.calls.petSay, s.calls.notify, s.calls.waSend].flat(), []);
  assert.equal(s.coach.nudge('go'), 'stopped');
  assert.equal(s.coach.nag(), null);
  assert.match(s.coach.startFocus(30, 'again'), /stand/i);
  assert.equal(s.store.list('focus').length, 1);
  // a block that is somehow still active kills nothing while standing down
  s.store.put('focus', { startAt: T0, endAt: T0 + H, reason: 'r', commitmentId: null, status: 'active', killed: [] });
  assert.deepEqual(await s.coach.sweep(), []);
  assert.deepEqual(s.calls.kill, []);
  // the built-in phrase works with coach disabled too
  const d = setup({ coach: { enabled: false } });
  assert.notEqual(d.coach.stopCheck('Ollie, stand down.'), '');
});

test('focus kill loop: kills only blocked games, never work tools; ends at endAt', async () => {
  const procs = [
    { pid: 900, name: 'Shooter-Win64-Shipping.exe', path: 'C:\\Games\\Shooter-Win64-Shipping.exe' },
    { pid: 901, name: 'WINWORD.EXE', path: 'C:\\Program Files\\Microsoft Office\\WINWORD.EXE' },
    { pid: 902, name: 'game.exe', path: 'D:\\SteamLibrary\\steamapps\\common\\G\\game.exe' },
  ];
  const s = setup({ procs, coach: { blockList: ['Shooter-Win64-Shipping.exe', 'WINWORD.EXE', 'steamapps\\common\\'] } });
  assert.match(s.coach.startFocus(30, 'deep work'), /Focus on/);
  assert.deepEqual((await s.coach.sweep()).map((k) => k.pid), [900, 902]);
  assert.deepEqual(s.calls.kill.filter((p) => p === 901), []);
  assert.deepEqual(s.store.list('focus').at(-1).killed.map((k) => k.name), ['Shooter-Win64-Shipping.exe', 'game.exe']);
  s.advance(31 * MIN);
  await s.coach.sweep();
  assert.equal(s.store.list('focus').at(-1).status, 'ended');
});

test('mind nudges: capped at level 2 and throttled to one per 30 min', () => {
  const s = setup();
  assert.equal(s.coach.nudge('Time to write', { level: 5 }), 'sent');
  assert.equal(s.coach.nag().level, 2);
  assert.equal(s.store.list('focus').length, 0);
  assert.deepEqual([s.calls.notify, s.calls.waSend].flat(), []);
  s.advance(29 * MIN);
  assert.equal(s.coach.nudge('again'), 'throttled');
  s.advance(MIN);
  assert.equal(s.coach.nudge('again'), 'sent');
  assert.equal(s.calls.petSay.length, 1);
  assert.equal(setup({ coach: { enabled: false } }).coach.nudge('x'), 'stopped');
});

test('completeByRef closes the matching commitment and reacts proud', () => {
  const s = setup();
  const a = s.coach.add({ text: 'Apply: Data analyst @ Acme', due: T0 + DAY, source: 'scout', ref: 'opp:x' });
  const b = s.coach.add({ text: 'other', due: T0 + DAY, source: 'user', ref: 'opp:y' });
  assert.equal(s.coach.completeByRef('opp:x'), true);
  assert.equal(s.store.get('commitments', a.id).status, 'done');
  assert.equal(s.store.get('commitments', a.id).doneAt, T0);
  assert.equal(s.store.get('commitments', b.id).status, 'open');
  assert.ok(s.calls.react.includes('proud'));
  assert.equal(s.coach.completeByRef('opp:x'), false);
  assert.equal(s.coach.completeByRef('opp:nope'), false);
});

test('a commitment 24 h past due becomes missed', () => {
  const s = setup();
  const c = s.coach.add({ text: 'x', due: T0, source: 'user' });
  s.at(T0 + DAY + MIN); s.coach.tick();
  assert.equal(s.store.get('commitments', c.id).status, 'missed');
  assert.ok(s.calls.react.includes('disappointed'));
  assert.equal(s.coach.summary().missedThisWeek, 1);
});

test('daily report: promised versus done, plus missed; sent once at the report hour', () => {
  const s = setup();
  const a = s.coach.add({ text: 'Alpha task', due: local(16, 12), source: 'user' });
  s.coach.add({ text: 'Beta task', due: local(16, 18), source: 'user' });
  s.store.put('commitments', { n: 99, text: 'Old gamma', due: local(15, 9), source: 'user', ref: null, goalId: null, status: 'missed', level: 5, lastNudgeAt: 0, createdAt: local(14, 9), doneAt: null });
  s.coach.command.run('done', String(a.n));
  const r = s.coach.report();
  assert.match(r, /Promised 2, done 1/);
  assert.match(r, /Alpha task/); assert.match(r, /Beta task/); assert.match(r, /Old gamma/);
  s.at(local(16, 21, 5)); s.coach.tick(); s.coach.tick();
  const reports = s.calls.tell.filter(([x]) => /Promised/.test(x));
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0][1], { urgent: true });
  assert.deepEqual(s.coach.summary(), { open: 1, dueToday: 1, missedThisWeek: 1, doneThisWeek: 1 });
});

test('promise command creates a commitment; a bad when gives usage', () => {
  const s = setup();
  const r = s.coach.command.run('promise', 'finish the README by tomorrow');
  assert.match(r, /#\d+/);
  const c = s.store.list('commitments')[0];
  assert.equal(c.text, 'finish the README');
  assert.equal(c.due, local(17, 17));
  assert.equal(c.source, 'user');
  assert.match(s.coach.command.run('promise', 'finish it by someday'), /Usage/);
  assert.match(s.coach.command.run('promise', 'no when at all'), /Usage/);
  assert.equal(s.store.list('commitments').length, 1);
  assert.match(s.coach.command.run('promises', ''), /finish the README/);
  assert.match(s.coach.command.run('drop', String(c.n)), /Dropped/);
  assert.equal(s.coach.command.run('report', 'on the market'), undefined, 'a report mission is not ours');
  assert.equal(s.coach.command.run('status', ''), undefined);
});

test('handlers: coachSave cannot clear the stop phrase; getCoach hides the hash', () => {
  const s = setup();
  s.coach.handlers.coachSetStopPhrase('three word phrase');
  s.coach.handlers.coachStandDown();
  const before = s.store.getSettings().coach;
  s.coach.handlers.coachSave({ stopPhraseHash: null, stopUntil: 0, focusMin: 45 });
  const after = s.store.getSettings().coach;
  assert.equal(after.stopPhraseHash, before.stopPhraseHash);
  assert.equal(after.stopUntil, before.stopUntil);
  assert.equal(after.focusMin, 45);
  const g = s.coach.handlers.getCoach();
  assert.equal(g.customPhrase, true);
  assert.equal(JSON.stringify(g).includes(before.stopPhraseHash), false);
  assert.equal(s.coach.tray[0].label, 'Stand down 2 h');
  assert.ok(s.coach.handlers.commitmentAdd({ text: 'y', due: 'in 1 h' }).id);
  assert.ok(s.coach.handlers.commitmentAdd({ text: 'y', due: 'whenever' }).error);
});

test('coach pages escape every shown string', async () => {
  const { PAGES } = await import('../ui/dashboard/pages.mjs');
  const bad = '<script>alert(1)</script>';
  const D = { now: T0, state: {}, coach: { focusMin: 60, customPhrase: false, standingDown: false, report: bad,
    focus: { status: 'active', endAt: T0, reason: bad, killed: [{ name: bad }] },
    commitments: [{ id: bad, n: 1, text: bad, due: T0, source: bad, status: 'open', level: 3, createdAt: T0 }] } };
  const html = PAGES.coach(D, {}) + PAGES.report(D, {}) + PAGES.approvals(D, {});
  assert.match(html, /&#60;script&#62;/);
  assert.doesNotMatch(html, /<script/);
});

test('stop phrase checked outside coach (the protected wiring in main): the next sweep cancels the focus block and kills nothing', async () => {
  const s = setup({ procs: [{ pid: 900, name: 'Shooter-Win64-Shipping.exe', path: '' }] });
  s.coach.startFocus(30, 'test');
  assert.match(createStop({ store: s.store, now: () => T0 }).check('ollie stand down'), /Standing down/);
  assert.deepEqual(await s.coach.sweep(), []);
  assert.deepEqual(s.calls.kill, []);
  assert.equal(s.store.list('focus').at(-1).status, 'cancelled');
});
