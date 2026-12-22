import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hubFacts } from './hub.mjs';
import { needsYou, activity, completed, costSplit, timeline, radarDots, pushSample, linePath, groupOf, nextPromise, sectionOf, TITLES } from '../ui/dashboard/hub-model.mjs';
import { PAGES, goalRing } from '../ui/dashboard/pages.mjs';

const T = Date.parse('2026-12-16T09:42:00');
const bad = '<script>alert(1)</script>';
const data = () => ({
  now: T,
  state: {
    tasks: [{ id: 't1', n: 3, missionId: 'm1', title: 'Research <b>x</b>', kind: 'research', status: 'working', progress: 'reading', startedAt: T - 6e4 },
      { id: 't2', n: 4, missionId: 'm1', title: 'Write', kind: 'write', status: 'done', endedAt: T - 1e3, costUsd: 0.5, tokens: 2000 },
      { id: 't3', n: 5, missionId: 'm2', title: 'Old', kind: 'other', status: 'done', endedAt: T - 2 * 864e5, costUsd: 9 }],
    cards: [{ id: 'c1', n: 7, taskId: 't1', category: 'install', summary: 'wants to install', status: 'pending', createdAt: T }],
    missions: [{ id: 'm1', text: 'm1', source: 'chat', createdAt: T - 5e5, endedAt: T - 4e5, status: 'done' }, { id: 'm2', text: 'm2', source: 'scout', createdAt: T - 3 * 864e5, status: 'done' }],
    chats: [], settings: { level: 'master', tools: {}, mind: {} }, usage: { costUsd: 0.5, tokens: 2000, tasks: 1 }, sys: { cpu: 40, ram: { used: 16, total: 32 }, gpu: { util: 90, memUsed: 8000, memTotal: 16000 } },
  },
  mind: { mood: 'curious', goals: [{ id: 'g1', title: 'Ship <demo-app> 1.0', progress: 140, due: '2027-01-31', status: 'active' }, { id: 'g2', title: 'gone', status: 'dropped' }],
    journal: [{ at: T, kind: 'skipped', text: 'busy' }, { at: T - 9e5, kind: 'skipped', text: 'busy' }, { at: T - 2e6, kind: 'thought', text: 'Push the README' }] },
  scout: { running: false, opportunities: [{ id: 'o1', kind: 'ip', title: 'Paper', why: 'flagship', score: 95, foundAt: T }, { id: 'o2', kind: 'product', title: 'demo-app', why: 'w', score: 90, foundAt: T + 1 }],
    outbox: [{ id: 'd1', n: 2, channel: 'email', status: 'draft', to: { name: 'Jane', email: 'jane@gr4b-careers.com' }, why: 'fit', text: 'hello' }] },
  upgrade: { wishes: [{ id: 'w1', title: 'sqlite-vec', status: 'idea', createdAt: T - 3e6 }], upgrades: [{ id: 'u1', status: 'awaiting_install', at: T, tests: { pass: 10, fail: 0 } }], crashes: [] },
  coach: { commitments: [{ id: 'k1', n: 1, text: 'CV', status: 'open', due: T - 6e4 }, { id: 'k2', n: 2, text: 'Outline', status: 'open', due: T + 36e5 }], focus: null, summary: {} },
  fleet: { enabled: false, devices: [], portability: [] },
  hub: { whatsapp: { present: true, connected: false }, alarms: [], glances: [], installers: [] },
});

test('needsYou gathers every item that blocks on the user (optional upgrade ideas excluded), so the bell, home and Approvals agree', () => {
  const kinds = needsYou(data()).map((x) => x.kind).sort();
  assert.deepEqual(kinds, ['card', 'draft', 'install', 'overdue']);
  assert.equal(needsYou({ state: {} }).length, 0);
});

test('activity: working task with mission progress, paused wins, idle when nothing runs', () => {
  const a = activity(data());
  assert.equal(a.mode, 'run');
  assert.equal(a.title, 'Research <b>x</b>');
  assert.deepEqual([a.done, a.total], [1, 2]);
  const d = data(); d.state.paused = true;
  assert.equal(activity(d).mode, 'stopped');
  const idle = data(); idle.state.tasks = []; idle.upgrade.wishes = [];
  assert.equal(activity(idle).mode, 'idle');
  assert.equal(activity(idle).act, 'standby');
  idle.state.tasks = [{ id: 'x', title: 'Draft the client email', kind: 'write', status: 'working' }];
  assert.equal(activity(idle).act, 'drafting');
});

test('completed counts only today, cost split only today by mission source', () => {
  assert.match(completed(data()).label, /1 mission done today/);
  assert.deepEqual(costSplit(data()).map((x) => [x.source, x.costUsd]), [['chat', 0.5]]);
});

test('timeline groups one scout run into one line and collapses repeated skips', () => {
  const t = timeline(data());
  assert.equal(t.filter((e) => e.text.startsWith('Scout found')).length, 1);
  assert.equal(t.filter((e) => e.text === 'Skipped a think: busy').length, 1);
});

test('nextPromise is the soonest open one; radar dots stay inside the figure; trend keeps an hour', () => {
  assert.equal(nextPromise(data()).id, 'k1');
  for (const p of radarDots(data().scout.opportunities)) { assert.ok(p.x >= 0 && p.x <= 480 && p.y >= 0 && p.y <= 280); }
  const s = [];
  for (let i = 0; i < 800; i++) pushSample(s, { cpu: i % 100, ram: { used: 1, total: 2 } }, T + i * 5000);
  assert.ok(s.length <= 720 && s.at(-1).at - s[0].at <= 3600000);
  pushSample(s, { cpu: null }, T);
  assert.match(linePath(s, 'cpu'), /^M0 /);
  assert.equal(groupOf('outreach'), 'scout');
});

test('every route lights one sidebar section and has a header title', () => {
  for (const r of ['home', ...Object.keys(PAGES)]) { assert.ok(sectionOf(r), `${r} has a section`); assert.ok(TITLES[r], `${r} has a title`); }
  assert.equal(groupOf('approvals'), 'approvals');
  assert.equal(groupOf('chat'), 'mind');
  assert.equal(groupOf('github'), 'tools');
  assert.equal(groupOf('nope'), '');
});

test('every page renders live data and escapes untrusted text', () => {
  const d = data();
  // Poison every string a model, web page, agent or device can set.
  d.state.tasks[0].title = bad; d.state.tasks[0].progress = bad; d.state.cards[0].summary = bad; d.state.missions[0].text = bad;
  d.state.chats = [{ id: bad, role: 'ollie', text: bad, at: T }];
  d.mind.journal[2].text = bad; d.mind.goals[0].title = bad;
  Object.assign(d.scout.opportunities[0], { title: bad, why: bad, url: 'javascript:alert(1)', contact: { name: bad } });
  Object.assign(d.scout.outbox[0], { why: bad, text: bad, to: { name: bad, email: 'jane@gr4b-careers.com' } });
  d.upgrade.wishes[0].title = bad; d.upgrade.crashes = [{ signature: bad, count: 1, lastAt: T }];
  d.coach.commitments[0].text = bad;
  d.fleet = { enabled: true, url: [bad], devices: [{ name: bad, platform: bad, version: bad, status: bad, detail: bad, lastSeen: T }], portability: [{ file: bad, line: 1, why: bad }] };
  d.hub = { whatsapp: { present: true, connected: true }, alarms: [{ at: new Date(T + 1e6).toISOString(), label: bad }], glances: [bad], installers: [{ name: bad, at: T }] };
  for (const [name, page] of Object.entries(PAGES)) {
    const html = page(d, { goal: 'g1', results: [{ kind: 'file', title: bad, subtitle: bad }], msg: bad });
    assert.doesNotMatch(html, /<script|href="javascript/, name);
  }
  assert.doesNotMatch(goalRing({ id: '"x', title: bad, progress: 5 }, 0), /<script|"x/);
  // The address a draft goes to is always on screen next to the approve button.
  assert.match(PAGES.outreach(d, {}), /jane@gr4b-careers\.com/);
  assert.match(PAGES.approvals(d, {}), /jane@gr4b-careers\.com/);
});

test('a stream that is off shows "not connected", never sample numbers', () => {
  for (const k of ['mind', 'coach', 'scout', 'upgrades', 'fleet']) assert.match(PAGES[k]({ state: {}, now: T }, {}), /not connected/);
});

test('hubFacts: WhatsApp link, upcoming alarms only, last 5 glances, newest kept installers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-'));
  writeFileSync(join(dir, 'Ollie-a.exe'), ''); writeFileSync(join(dir, 'notes.txt'), '');
  const f = hubFacts({ version: '1', hookOk: true, wa: { isConnected: () => true }, installersDir: dir, now: T,
    alarms: [{ at: new Date(T + 6e4).toISOString(), label: 'a', fired: false }, { at: new Date(T + 6e4).toISOString(), label: 'b', fired: true }, { at: new Date(T - 864e5).toISOString(), label: 'c', fired: false }],
    glances: ['1', '2', '3', '4', '5', '6'] });
  assert.deepEqual(f.whatsapp, { present: true, connected: true });
  assert.deepEqual(f.alarms.map((a) => a.label), ['a']);
  assert.deepEqual(f.glances, ['2', '3', '4', '5', '6']);
  assert.deepEqual(f.installers.map((i) => i.name), ['Ollie-a.exe']);
  assert.deepEqual(hubFacts({ installersDir: join(dir, 'missing') }).whatsapp, { present: false, connected: false });
});
