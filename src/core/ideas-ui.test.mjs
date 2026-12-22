import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES } from '../ui/dashboard/pages.mjs';

const T = Date.parse('2026-12-17T09:00:00');
const bad = '<img src=x onerror=alert(1)>';
const ideas = (s = 'x') => ({
  proposals: [
    { id: 'i1', n: 1, title: s, why: s, source: 'idea', status: 'proposed', createdAt: T,
      scorecard: { does: s, goals: [s], value: 4, overlap: { feature: s, extendInstead: true }, cost: { ramMb: 300, loops: 1, sections: 0, loc: 120, upkeep: 2 },
        risk: [s], evidence: s, verdict: 'merge', target: 'coach', reason: s, needsCoreCard: true } },
    { id: 'i2', n: 2, title: 'Weather', source: 'idea', status: 'proposed', createdAt: T },
    { id: 'i3', n: 3, title: 'Fleet', source: 'prune', status: 'proposed', createdAt: T },
  ],
  capacity: { caps: { hubSections: 8, backgroundLoops: 6, idleRamMb: 600 }, used: { hubSections: 8, backgroundLoops: 4 },
    features: [{ id: 'fleet', label: 'Fleet hub', section: 'fleet', loops: 1, usageKeys: ['page:fleet'] }] },
  usage: [{ key: 'page:missions', kind: 'page', name: 'missions', count: 88, lastAt: T }, { key: s, kind: 'act', name: s, count: 3, lastAt: T }],
  unused: ['page:fleet'],
});
const D = (I) => ({ now: T, state: {}, upgrade: { wishes: [], upgrades: [], crashes: [] }, ideas: I });

test('upgrades shows the idea form, verdicts, scorecard, buttons and the capacity budget', () => {
  const html = PAGES.upgrades(D(ideas('Fits inside Coach')), {});
  assert.match(html, /data-form="idea"/);
  assert.match(html, /Judge my idea/);
  assert.match(html, /class="pill amber">merge</);
  assert.match(html, /Fits inside Coach/);
  for (const op of ['ok', 'park', 'no']) assert.match(html, new RegExp(`data-act="idea" data-id="i1" data-op="${op}"`));
  assert.match(html, /Needs a core approval/);
  assert.match(html, /Being judged…/);
  assert.match(html, /Retire Fleet/);
  assert.match(html, /unused for 30 days/);
  assert.match(html, /8 \/ 8/);
  assert.match(html, /Full: a new feature must replace or merge/);
});

test('system shows top usage and unused features by label', () => {
  const html = PAGES.system(D(ideas()), {});
  assert.match(html, /page:missions/);
  assert.match(html, /Fleet hub/);
  assert.match(html, /never what you type/);
});

test('agent-supplied idea text is escaped', () => {
  for (const page of ['upgrades', 'system']) assert.doesNotMatch(PAGES[page](D(ideas(bad)), {}), /<img/, page);
  assert.match(PAGES.upgrades(D(ideas(bad)), {}), /&#60;img/);
});

test('missing ideas data renders without throwing', () => {
  for (const page of ['upgrades', 'system']) {
    assert.doesNotMatch(PAGES[page](D(undefined), {}), /data-form="idea"/);
    PAGES[page](D({}), {});
    PAGES[page]({ state: {}, now: T }, {});
  }
});
