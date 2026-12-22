import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayView, needsView, chatView, levelView } from './remote.mjs';

test('dayView numbers tasks by list position, like pc did <n>', () => {
  const v = dayView({ date: '2026-12-21', kind: 'busy', quiet: 0, day: { tasks: [{ id: 'a', title: 'A', minutes: 30, status: 'done', key: 'k', goalId: 'g' }, { id: 'b', title: 'B', minutes: 15, status: 'open', why: 'Promise' }] } });
  assert.deepEqual(v, { date: '2026-12-21', kind: 'busy', quiet: false, tasks: [{ n: 1, title: 'A', minutes: 30, status: 'done', why: '' }, { n: 2, title: 'B', minutes: 15, status: 'open', why: 'Promise' }] });
  assert.deepEqual(dayView({ date: 'd', kind: 'free', day: null }).tasks, []);
});

test('needsView: pending cards only, by number, task title or tool', () => {
  const v = needsView([{ n: 9, status: 'pending', tool: 'Bash', summary: 's', category: 'install', taskId: 't' }, { n: 2, status: 'allowed' }, { n: 3, status: 'pending', tool: 'Write' }], [{ id: 't', title: 'Writer' }]);
  assert.deepEqual(v, [{ n: 3, title: 'Write', summary: '', category: '' }, { n: 9, title: 'Writer', summary: 's', category: 'install' }]);
});

test('chatView: oldest first, last 30, only role/text/at', () => {
  const chats = Array.from({ length: 40 }, (_, i) => ({ id: i, role: 'user', text: `m${i}`, at: 100 - i, sources: ['x'] })).concat({ role: 'ollie', text: '', at: 0 });
  const v = chatView(chats);
  assert.equal(v.length, 30);
  assert.deepEqual(v[0], { role: 'user', text: 'm29', at: 71 });
  assert.equal(v.at(-1).text, 'm0', 'newest last');
});

test('levelView keeps what the Level tab shows', () => {
  assert.deepEqual(levelView({ level: 2, xp: 70, into: 10, need: 140, stats: { craft: 1 }, week: { activeDays: 1, streak: 0 }, rank: { rank: 'D', next: 'n' }, bosses: {} }),
    { level: 2, xp: 70, into: 10, need: 140, rank: 'D', next: 'n', stats: { craft: 1 }, week: { activeDays: 1, streak: 0 } });
});
