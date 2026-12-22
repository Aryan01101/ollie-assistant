import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapModel, mapHtml, maxSlots } from '../ui/dashboard/lifemap.mjs';

const now = Date.UTC(2026, 11, 17);
const D = {
  now,
  projects: { projects: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}`, path: `C:\\projects\\p${i}`, lastAt: now - i * 36e5, sessions: [{ id: 's', at: now }] })) },
  mind: { goals: [
    ...Array.from({ length: 14 }, (_, i) => ({ id: `g${i}`, title: `Goal ${i}`, progress: i * 7, due: i % 2 ? '2027-06-30' : null, status: 'active' })),
    { id: 'gx', title: 'Dropped goal', progress: 0, status: 'dropped' },
  ] },
};
const overlap = (a, b) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

test('life map: every state fits the window with no overlapping nodes', () => {
  for (const [W, H] of [[1100, 700], [1366, 768], [1600, 900]]) for (const M of [{ work: true, goals: true }, { work: false, goals: true }, { work: true, goals: false }]) {
    const { nodes } = mapModel(D, M, W, H);
    assert.ok(nodes.length <= 40);
    for (const n of nodes) assert.ok(Math.abs(n.x) + n.w / 2 <= W / 2 && Math.abs(n.y) + n.h / 2 <= H / 2, `${n.key} off screen at ${W}x${H}`);
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) assert.ok(!overlap(nodes[i], nodes[j]), `${nodes[i].key} overlaps ${nodes[j].key} at ${W}x${H}`);
  }
});

test('life map: projects and goals past the slots collapse into "+N more"; no goals shows a chat node; dropped goals are left out', () => {
  const { nodes } = mapModel(D, { work: true, goals: true }, 1366, 768);
  const projects = nodes.filter((n) => n.key.startsWith('p:'));
  assert.equal(projects.length, maxSlots(768));
  assert.equal(projects.find((n) => n.key === 'p:more').label, `+${20 - maxSlots(768) + 1} more`);
  assert.equal(nodes.find((n) => n.key === 'goal:more').label, `+${14 - maxSlots(768) + 1} more`);
  assert.ok(!nodes.some((n) => n.key === 'goal:gx'));
  assert.ok(mapModel({ now }, { goals: true }, 1366, 768).nodes.some((n) => n.key === 'goal:none' && n.href === '#chat'));
  const html = mapHtml(D, { goals: true, sel: 'goal:g1' }, 1366, 768);
  assert.match(html, /href="#goal" data-goal="g1"/);
  assert.match(html, /Click Work or Goals/);
});
