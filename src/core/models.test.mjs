import test from 'node:test';
import assert from 'node:assert/strict';
import { pickModel, createModelLog } from './models.mjs';

test('pickModel: each kind of work gets its tier', () => {
  const id = (t, m) => pickModel(t, m).id;
  assert.equal(id({ role: 'plan' }), 'sonnet');
  assert.equal(id({ title: 'Write the quarterly report', kind: 'write' }, { source: 'chat' }), 'opus');
  assert.equal(id({ title: 'Scout: look around' }, { source: 'scout' }), 'sonnet');
  assert.equal(id({ title: 'Upgrade: research' }, { source: 'upgrade' }), 'sonnet');
  assert.equal(id({ title: 'Upgrade: add a button' }, { source: 'upgrade' }), 'opus');
  assert.equal(id({ title: 'Fix the parser', kind: 'code' }, { source: 'chat' }), 'opus');
  assert.equal(id({ title: 'Extract the text of the open Word file', kind: 'other' }, { source: 'chat' }), 'haiku');
  assert.equal(id({ title: 'Compare laptops', kind: 'research' }, { source: 'chat' }), 'sonnet');
  assert.equal(id({ title: 'Something', kind: 'other' }, { source: 'chat' }), 'sonnet');
  assert.match(pickModel({ kind: 'code' }).why, /code/);
});

test('pickModel: a settings override maps a tier to another', () => {
  assert.equal(pickModel({ kind: 'code' }, null, { best: 'smart' }).id, 'sonnet');
  assert.equal(pickModel({ kind: 'code' }, null, { best: 'nonsense' }).id, 'opus');
});

test('model log: records, counts, newest first, and logs a line', () => {
  const lines = [];
  let t = 0;
  const l = createModelLog({ log: (s) => lines.push(s), now: () => ++t, max: 3 });
  for (const m of ['a', 'b', 'c', 'd']) l.record({ model: m, label: m.toUpperCase(), what: `job ${m}`, why: 'w' });
  assert.deepEqual(l.recent().map((e) => e.model), ['d', 'c', 'b']);
  assert.deepEqual(l.counts(), { B: 1, C: 1, D: 1 });
  assert.match(lines[0], /^model: A \(a, claude\) for job a: w$/);
});
