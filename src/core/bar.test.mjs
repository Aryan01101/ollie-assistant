import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate } from './calc.mjs';
import { parseAlarm, createAlarms } from './alarms.mjs';
import { sanitizeQuery, searchFiles, search } from './search.mjs';
import { routeChat } from './router.mjs';
import { createStore } from './store.mjs';

test('calc', () => {
  assert.equal(evaluate('2+3*4'), 14);
  assert.equal(evaluate('(1+2)^2'), 9);
  assert.equal(evaluate('10 x 3'), 30);
  assert.equal(evaluate('7 × 2'), 14);
  assert.equal(evaluate('-2^2'), -4);
  assert.equal(evaluate('2*-3'), -6);
  assert.equal(evaluate('10 % 4'), 2);
  assert.equal(evaluate('sqrt(16)+1.5'), 5.5);
  assert.equal(evaluate('2^3^2'), 512);
  assert.equal(evaluate('process.exit()'), null);
  assert.equal(evaluate('(1+2'), null);
  assert.equal(evaluate('1/0'), null);
  assert.equal(evaluate(''), null);
  assert.equal(evaluate('2 3'), null);
});

test('parseAlarm', () => {
  const t0 = new Date(2026, 11, 15, 8, 0, 0);
  const r = parseAlarm('remind me in 20 min to call mum', t0);
  assert.equal(r.at.getTime(), t0.getTime() + 20 * 60000);
  assert.equal(r.label, 'call mum');
  const a = parseAlarm('alarm 7am', t0);
  assert.equal(a.at.getTime(), new Date(2026, 11, 16, 7, 0).getTime());
  assert.equal(a.label, 'Alarm');
  assert.equal(parseAlarm('alarm 07:30', t0).at.getTime(), new Date(2026, 11, 16, 7, 30).getTime());
  const p = parseAlarm('remind me at 5:30pm to X', t0);
  assert.equal(p.at.getTime(), new Date(2026, 11, 15, 17, 30).getTime());
  assert.equal(p.label, 'X');
  const s = parseAlarm('in 2 hours stretch', t0);
  assert.equal(s.at.getTime(), t0.getTime() + 2 * 3600000);
  assert.equal(s.label, 'stretch');
  assert.equal(parseAlarm('hello there', t0), null);
  assert.equal(parseAlarm('alarm 25:00', t0), null);
});

test('alarm due in the past fires once on start', () => {
  const store = createStore(mkdtempSync(join(tmpdir(), 'ollie-alarms-')));
  const fired = [];
  const al = createAlarms({ store, fire: (a) => fired.push(a) });
  al.add(new Date(Date.now() - 60000), 'late');
  al.add(new Date(Date.now() + 3600000), 'later');
  al.start(); al.stop();
  al.start(); al.stop();
  assert.equal(fired.length, 1);
  assert.equal(fired[0].label, 'late');
});

test('search sanitiser', async () => {
  assert.equal(sanitizeQuery("it's 100%"), 'its 100');
  assert.equal(sanitizeQuery("'; drop"), 'drop');
  assert.equal(sanitizeQuery('ré_sumé-1.pdf'), 'ré_sumé-1.pdf');
  assert.deepEqual(await searchFiles(''), []);
  assert.deepEqual(await searchFiles("'%"), []);
});

test('search order: calc first, mission last', async () => {
  const res = await search('2+2', { apps: async () => [], files: async () => [{ name: 'x', path: 'C:\\x', kind: 'file' }] });
  assert.equal(res[0].kind, 'calc');
  assert.equal(res[0].payload.value, 4);
  assert.equal(res.at(-1).kind, 'mission');
  assert.equal(res.at(-1).title, 'Ask Ollie: 2+2');
});

test('search ranks apps prefix, word-start, substring', async () => {
  const apps = async () => [{ name: 'Microsoft Edge' }, { name: 'Ledger' }, { name: 'Edge Tool' }, { name: 'Paint' }];
  const res = await search('edge', { apps, files: async () => [] });
  assert.deepEqual(res.filter((r) => r.kind === 'app').map((r) => r.title), ['Edge Tool', 'Microsoft Edge', 'Ledger']);
});

test('routeChat', async () => {
  const never = async () => { throw new Error('should not classify'); };
  assert.equal((await routeChat('open blender', { classify: never })).type, 'open');
  assert.equal((await routeChat('open blender', { classify: never })).query, 'blender');
  assert.equal((await routeChat('hello', { gpuBusy: true, classify: never })).type, 'mission');
  assert.deepEqual(await routeChat('3*3', { classify: never }), { type: 'calc', value: 9 });
  assert.equal((await routeChat('alarm 7am', { classify: never })).type, 'alarm');
  assert.equal((await routeChat('hello', { classify: async () => 'chat' })).type, 'chat');
  assert.equal((await routeChat('hello', { classify: never })).type, 'mission');
});
