import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES, todayCard, aboutTime } from '../ui/dashboard/pages.mjs';
import { aboutTime as coreAbout } from './dayplan.mjs';
import { TITLES, sectionOf } from '../ui/dashboard/hub-model.mjs';

const task = (id, status = 'open', extra = {}) => ({ id, key: id, title: `Task ${id}`, minutes: 45, why: 'For <b>goal</b>', status, ...extra });
const D = (tasks, extra = {}) => ({ now: new Date(2026, 11, 20, 9).getTime(), day: { date: '2026-12-20', quiet: false, kind: 'free', day: { tasks }, week: [], ...extra } });

test('Today card: date, day type, time left, Done / Skip / Tomorrow per open task, the busy and free toggles; text escaped', () => {
  const html = todayCard(D([task('a'), task('b', 'done'), task('c', 'open', { held: 7 })]));
  assert.match(html, /<h2>Today<\/h2>/);
  assert.match(html, /Free day/);
  assert.match(html, /Sunday 20 December · 3 tasks · about 1½ h left/);
  for (const op of ['done', 'skip', 'tomorrow', 'hold']) assert.match(html, new RegExp(`data-act="day" data-op="${op}" data-id="a"`));
  assert.doesNotMatch(html, /data-op="done" data-id="b"/); // closed tasks show their state, no buttons
  assert.match(html, /Promise #7/);
  assert.match(html, /data-op="busy"/); assert.match(html, /data-op="free"/);
  assert.match(html, /For &#60;b&#62;goal/);
  assert.doesNotMatch(html, /<b>goal<\/b>/);
});

test('Today card: empty and quiet states say what goes there; no planner, no card', () => {
  assert.match(todayCard(D([])), /Nothing planned for today\.[^]*data-op="free"/);
  assert.match(todayCard({ now: 0, day: { quiet: true, kind: 'normal', day: null } }), /Quiet hours/);
  assert.equal(todayCard({ now: 0 }), '');
});

test('Coach > Plan lists the coming week as rows (not a grid); Settings has Connect Outlook calendar', () => {
  assert.equal(TITLES.plan, 'Plan');
  assert.equal(sectionOf('plan').id, 'coach');
  const week = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${20 + i}`, kind: i === 6 ? 'free' : 'normal', count: 3, minutes: 180, deadlines: 0, top: 'X' }));
  const html = PAGES.plan(D([], { week }));
  assert.equal((html.match(/class="item /g) || []).length, 7 + 4);
  assert.match(html, /3 tasks, about 3 h/);
  assert.match(PAGES.settings({ state: { settings: {} }, day: { calendarState: { signedIn: false } } }), /data-act="calendar" data-op="in"[^>]*>.*Connect Outlook calendar/);
  assert.match(PAGES.settings({ state: { settings: {} }, day: { calendarState: { signedIn: true } } }), /Connected, read-only/);
});

test('the hub and the core word time the same way', () => {
  for (const m of [15, 45, 60, 75, 90, 150, 180, 360]) assert.equal(aboutTime(m), coreAbout(m));
});

test('Today card: the morning plan shows as "You said: ..." (a cue as words, a time as hh:mm), escaped; nothing without one', () => {
  const card = (plan) => todayCard({ ...D([task('a')]), day: { ...D([]).day, day: { tasks: [task('a')], plan } } });
  assert.match(card({ taskId: 'a', at: null, cue: 'after <lunch>' }), /You said: after &#60;lunch&#62;/);
  assert.match(card({ taskId: 'a', at: new Date(2026, 11, 20, 10).getTime(), cue: '' }), /You said: 10:00/);
  assert.doesNotMatch(card(undefined), /You said/);
});
