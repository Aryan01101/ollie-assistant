import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createClaims } from './claims.mjs';
import { levelOf, xpToNext, xpEvents, capped, vitality, rankOf, weeks, bosses, experimentLog, levelSummary, makeClaim, proofOf, goalStat, statValue, motivationOn } from './levels.mjs';

const at = (d, h = 10, m = 0) => new Date(2027, 0, d, h, m).getTime(); // Jan 2027: the 4th is a Monday
const task = (minutes, extra = {}) => ({ minutes, status: 'done', ...extra });
const day = (d, tasks, extra = {}) => ({ date: `2027-01-${String(d).padStart(2, '0')}`, tasks: tasks.map((t, i) => ({ at: at(d, 10 + i), ...t })), ...extra });
const claim = (kind, tier, verified = 'evidence', extra = {}) => ({ kind, tier, verified, at: at(5), ...extra });

test('level curve: 60 + 40 per level (front-loaded), level 1 at 0 XP, never below', () => {
  assert.equal(xpToNext(1), 100);
  assert.deepEqual(levelOf(0), { level: 1, xp: 0, into: 0, need: 100 });
  assert.deepEqual(levelOf(99), { level: 1, xp: 99, into: 99, need: 100 });
  assert.deepEqual(levelOf(100), { level: 2, xp: 100, into: 0, need: 140 });
  assert.equal(levelOf(100 + 140 + 180).level, 4);
  assert.equal(levelOf(-50).level, 1);
});

test('XP sources: day tasks (x1.5 carried or held), backlog done elsewhere, promises, focus capped, claims', () => {
  const goals = [{ id: 'g', title: 'demo-app 1.0', status: 'active' }];
  const ev = xpEvents({
    goals,
    days: [day(4, [task(30, { goalId: 'g', backlogId: 'b1' }), task(40, { carried: true }), task(20, { held: 3 }), { minutes: 60, status: 'skipped' }])],
    backlog: [{ id: 'b1', goalId: 'g', minutes: 30, status: 'done', doneAt: at(4) }, { id: 'b2', goalId: 'g', minutes: 45, status: 'done', doneAt: at(4, 15) }, { id: 'b3', goalId: 'g', minutes: 45, status: 'open' }],
    commitments: [{ status: 'done', due: at(4, 12), doneAt: at(4, 11) }, { status: 'done', due: at(4, 12), doneAt: at(4, 13) }, { status: 'missed', due: at(4) }],
    focus: [{ status: 'ended', startAt: at(4, 9), endAt: at(4, 11) }, { status: 'ended', startAt: at(4, 14), endAt: at(4, 15) }, { status: 'cancelled', startAt: at(4, 16), endAt: at(4, 17) }],
    claims: [claim('cve', 'major')],
  });
  const xp = (pred) => ev.filter(pred).reduce((n, e) => n + e.xp, 0);
  assert.equal(xp((e) => e.stat === 'craft' && !e.claim), 30 + 45); // the day task and the backlog step done outside the list; b1 not twice
  assert.equal(xp((e) => e.minutes === 40), 60); // 40 x 1.5 carried
  assert.equal(xp((e) => e.minutes === 20), 30); // held
  assert.equal(xp((e) => e.xp === 25 || e.xp === 10), 35); // on time 25, late 10
  assert.equal(xp((e) => e.stat === null && e.minutes >= 60), 120); // focus: 120 + 60 but 120 a day at most
  assert.equal(xp((e) => !e.self && !e.claim), 0); // only claims are outside the cap
  assert.equal(xp((e) => e.claim), 1000);
});

test('self-reported XP is capped at 1.5x the day’s capacity; verified XP and claims are not', () => {
  const days = [day(4, [task(90), task(90), task(90), task(90)])]; // 360 on a normal Monday: cap 270
  const ev = xpEvents({ days, claims: [claim('sale', 'headline')] });
  const { events, over } = capped(ev, { days });
  assert.equal(Math.round(events.filter((e) => e.self).reduce((n, e) => n + e.xp, 0)), 270);
  assert.equal(events.reduce((n, e) => n + e.xp, 0), 270 + 3000);
  assert.ok(over.has('2027-01-04'));
  // a self claim is inside the cap: it can't be farmed with notes
  const notes = capped(xpEvents({ claims: [claim('talk', 'headline', 'self'), claim('talk', 'headline', 'self')] }), {}).events;
  assert.equal(Math.round(notes.reduce((n, e) => n + e.xp, 0)), 270);
});

test('Vitality falls with quiet-hours work and overwork, and only over the last 14 days', () => {
  const ev = xpEvents({ days: [day(4, [task(30, { at: at(4, 23, 30) })]), day(5, [task(30, { at: at(5, 2) })]), day(6, [task(30, { at: at(6, 23, 10) })]), day(7, [task(30)])] });
  const v = vitality(ev, new Set(), at(10));
  assert.deepEqual(v, { value: 11, nights: 3, over: 0, low: true });
  assert.equal(vitality(ev, new Set(), at(30)).value, 14); // older than 14 days: back to full
  assert.equal(vitality([], new Set(['2027-01-08']), at(10)).value, 13);
});

test('Rank moves only with proof: D, C at 3, B at 8 with a major, A at 15 with 4 major, S at 25 when no headline goals are set', () => {
  const minor = (n, v) => Array.from({ length: n }, () => claim('post', 'minor', v));
  assert.equal(rankOf([]).rank, 'D');
  assert.equal(rankOf(minor(5, 'self')).rank, 'D');
  assert.match(rankOf(minor(1)).next, /2 more claims with proof for Rank C/);
  assert.equal(rankOf(minor(3)).rank, 'C');
  assert.equal(rankOf(minor(8)).rank, 'C');
  assert.match(rankOf(minor(8)).next, /1 major one/);
  assert.equal(rankOf([...minor(7), claim('cve', 'major')]).rank, 'B');
  assert.equal(rankOf([...minor(11), ...['cve', 'pr', 'course', 'savings'].map((k) => claim(k, 'major'))]).rank, 'A');
  const four = ['cve', 'pr', 'course', 'savings'].map((k) => claim(k, 'major'));
  assert.match(rankOf([...minor(20), ...four]).next, /^1 more claim for Rank S$/);
  assert.equal(rankOf([...minor(21), ...four]).rank, 'S');
  assert.equal(rankOf([...minor(21), ...four]).next, 'Rank S reached.');
});

test('weeks: active days this week, a streak only of weeks with 4+ days', () => {
  const act = (...ds) => ds.map((d) => ({ at: at(d), xp: 1 }));
  const wk = (...a) => { const w = weeks(...a); return { activeDays: w.activeDays, streak: w.streak }; };
  assert.deepEqual(wk(act(11, 12), at(13)), { activeDays: 2, streak: 0 });
  assert.deepEqual(wk(act(4, 5, 6, 7, 11, 12), at(13)), { activeDays: 2, streak: 1 }); // last week counts, this week not yet
  assert.deepEqual(wk(act(4, 5, 6, 7, 11, 12, 13, 14), at(14)), { activeDays: 4, streak: 2 });
  assert.deepEqual(wk(act(4, 5, 6, 11, 12, 13, 14), at(14)), { activeDays: 4, streak: 1 }); // a broken week ends it: new streak
  assert.deepEqual(weeks([{ at: at(11), claim: true }], at(13)).activeDays, 0);
});

test('rest tokens: 1 per 2 streak weeks (2 at most); a short week spends one and the streak holds', () => {
  const act = (...ds) => ds.map((d) => ({ at: at(d), xp: 1, minutes: 30 }));
  const four = (mon) => [mon, mon + 1, mon + 2, mon + 3];
  // Jan 4, 11 full; Jan 18 short (1 day); Jan 25 full; now in the week of Feb 1
  const w = weeks(act(...four(4), ...four(11), 18, ...four(25)), at(32));
  assert.deepEqual([w.streak, w.tokens, w.rested], [3, 0, false]); // the token went on the 18th's week
  assert.deepEqual([weeks(act(...four(4), ...four(11), 18), at(25)).rested, weeks(act(...four(4), ...four(11), 18), at(25)).streak], [true, 2]);
  assert.equal(weeks(act(...four(4), 11), at(25)).streak, 0); // one streak week earns nothing yet: a short week ends it
  const six = [4, 11, 18, 25, 32, 39].flatMap(four);
  assert.equal(weeks(act(...six), at(46)).tokens, 2); // held at 2
  assert.deepEqual([weeks(act(...four(4), ...four(11)), at(25)).streak, weeks(act(...four(4), ...four(11)), at(25)).tokens], [2, 0]); // a week off spends it too
});

test('48-hour repair: a missed day counts when one of the next two days has an hour of work; each repair day repairs one', () => {
  const ev = (d, minutes) => ({ at: at(d), xp: minutes, minutes });
  // Mon 4, Tue 5 done; Wed 6 missed; Thu 7 an hour: repairs Wed
  assert.deepEqual([weeks([ev(4, 30), ev(5, 30), ev(7, 60)], at(7)).activeDays, weeks([ev(4, 30), ev(5, 30), ev(7, 60)], at(7)).repaired], [4, 1]);
  assert.equal(weeks([ev(4, 30), ev(5, 30), ev(7, 30)], at(7)).activeDays, 3); // half an hour is only its own day
  assert.equal(weeks([ev(4, 30), ev(8, 60)], at(8)).activeDays, 3); // Fri repairs Thu (or Wed), not both: 4, one repaired, 8
  assert.equal(weeks([ev(4, 30), ev(9, 60)], at(9)).repaired, 1); // 48 hours: Sat repairs Thu or Fri, never Wed
  assert.equal(weeks([ev(4, 30), ev(5, 30), ev(6, 30), ev(8, 60)], at(8)).streak, 1); // a repaired Thu makes the streak week
});

test('bosses: HP is open backlog minutes, the final blow needs proof, three featured', () => {
  const goals = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: `Goal ${id}`, status: 'active' })).concat({ id: 'x', status: 'done' });
  const backlog = [{ goalId: 'a', minutes: 60, status: 'done' }, { goalId: 'a', minutes: 40, status: 'open' }, { goalId: 'b', minutes: 30, status: 'done' }];
  const b = bosses(goals, backlog, [claim('release', 'headline', 'self', { goalId: 'b' })]);
  assert.deepEqual(b.featured.map((x) => [x.id, x.hp, x.max, x.phase, x.state]), [['a', 40, 100, 2, 'fighting'], ['b', 0, 30, 3, 'final'], ['c', 0, 0, 1, 'fighting']]);
  assert.deepEqual(b.gate.map((x) => x.id), ['d']);
  const won = bosses(goals, backlog, [claim('release', 'headline', 'evidence', { goalId: 'b' })]);
  assert.deepEqual(won.defeated.map((x) => x.id), ['b']);
});

test('claims: a link, path or ID is evidence; a bare note is self; unknown kinds and empty proof fail', () => {
  assert.deepEqual(proofOf('CVE-2027-1234 my first one'), { proof: { type: 'id', value: 'CVE-2027-1234' }, note: 'my first one' });
  assert.equal(proofOf('https://github.com/x/y/releases/tag/v1.0.0').proof.type, 'url');
  assert.equal(proofOf('C:\\Users\\me\\results.pdf').proof.type, 'file');
  assert.equal(proofOf('got an A in maths').proof.type, 'note');
  const c = makeClaim({ kind: 'CVE', proof: 'CVE-2027-1234' }, 5);
  assert.deepEqual([c.kind, c.tier, c.stat, c.verified, c.title, c.at], ['cve', 'major', 'craft', 'evidence', 'Security advisory (CVE) credited to you', 5]);
  assert.equal(makeClaim({ kind: 'course', proof: 'got an A' }, 5).verified, 'self');
  assert.match(makeClaim({ kind: 'trophy', proof: 'x1234' }, 5).error, /Unknown kind/);
  assert.match(makeClaim({ kind: 'cve', proof: '  ' }, 5).error, /needs proof/);
});

test('goal stats from the title or the goal’s own tag; stat values have diminishing returns', () => {
  assert.equal(goalStat({ title: 'Read 12 books' }), 'knowledge');
  assert.equal(goalStat({ title: 'Save for a trip' }), 'wealth');
  assert.equal(goalStat({ title: 'Start a blog' }), 'reach');
  assert.equal(goalStat({ title: 'demo-app 1.0' }), 'craft');
  assert.equal(goalStat({ title: 'demo-app 1.0', stat: 'reach' }), 'reach');
  assert.deepEqual([0, 10, 1000, 4000].map(statValue), [0, 1, 10, 20]);
});

test('experiment log: per week, counts only', () => {
  const log = experimentLog({ days: [day(4, [task(45), task(30), { minutes: 9, status: 'open' }]), day(11, [task(20)])],
    nudges: [{ at: at(11), kind: 'back', acted: true }, { at: at(12), kind: 'game' }], now: at(13), weeksBack: 2 });
  assert.deepEqual(log, [{ week: '2027-01-11', tasks: 1, nudges: 2, acted: 1 }, { week: '2027-01-04', tasks: 2, nudges: 0, acted: 0 }]);
});

test('summary: an empty store starts at Level 1, Rank D, full Vitality; motivation switches default on', () => {
  const s = levelSummary({}, { now: at(13) });
  assert.deepEqual([s.level, s.xp, s.rank.rank, s.stats.vitality, s.stats.craft, s.week.streak], [1, 0, 'D', 14, 0, 0]);
  assert.equal(motivationOn({}, 'xp'), true);
  assert.equal(motivationOn({ motivation: { xp: false } }, 'xp'), false);
});

test('stream: pc claim stores a permanent claim, pc level reports, getLevels carries claims, switches and the log', () => {
  const store = createStore(mkdtempSync(join(tmpdir(), 'levels-')));
  const L = createClaims({ store, now: () => at(13) });
  assert.match(L.command.run('claim', ''), /^Kinds: release, stars/);
  assert.match(L.command.run('claim', 'cve CVE-2027-1234 SSRF in a router'), /^Claimed: SSRF in a router \(major\)\. It counts toward Rank\./);
  assert.match(L.command.run('claim', 'course got an A'), /counts for XP, not Rank/);
  assert.match(L.command.run('claim', 'trophy x'), /Unknown kind/);
  assert.equal(L.command.run('today', ''), undefined);
  assert.equal(store.list('claims').length, 2);
  assert.match(L.command.run('level', ''), /^Level \d+ \(\d+\/\d+ XP to \d+\), Rank D\. 2 more claims with proof for Rank C\.$/);
  const g = L.handlers.getLevels();
  assert.equal(g.claims.length, 2);
  assert.ok(g.motivation.every((m) => m.on) && g.motivation.some((m) => m.key === 'nudges'));
  assert.equal(g.log.length, 4);
  assert.match(L.handlers.claimAdd({ kind: 'release', proof: 'https://example.com/v1.0.0', goalId: 'nope' }), /^Claimed/);
  assert.equal(store.list('claims').at(-1).goalId, null); // an unknown goal is dropped, not stored
});
