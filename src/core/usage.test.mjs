import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUsage } from './usage.mjs';

const DAY = 24 * 60 * 60000;
// Wednesday 16 Dec 2026, 10:00 local.
const T0 = new Date(2026, 11, 16, 10, 0).getTime();

// In-memory stand-in with the store.mjs list/put shape; logs every put so tests can inspect what reached disk.
function fakeStore() {
  const rows = [], puts = [];
  return {
    puts,
    list: (c) => { assert.equal(c, 'usage'); return rows.map((r) => structuredClone(r)); },
    put: (c, obj) => {
      assert.equal(c, 'usage');
      puts.push(structuredClone(obj));
      const i = rows.findIndex((r) => r.id === obj.id);
      if (i >= 0) rows[i] = structuredClone(obj); else rows.push(structuredClone(obj));
      return obj;
    },
  };
}

function setup() {
  const store = fakeStore();
  let t = T0;
  const usage = createUsage({ store, now: () => t, flushMs: 1e9 });
  return { store, usage, at: (ms) => { t = ms; }, advance: (ms) => { t += ms; } };
}

test('track sanitises names and rejects free text and bad kinds', () => {
  const { usage, store } = setup();
  assert.equal(usage.track('page', 'Scout'), true);
  assert.equal(usage.track('cmd', 'focus_mode-2'), true);
  for (const [k, n] of [['page', ''], ['page', 'my password is hunter2'], ['chat', 'hi!'], ['bar', 'x'.repeat(41)],
    ['bar', 'café'], ['page', null], ['page', 42], ['nope', 'scout'], [undefined, 'scout']]) {
    assert.equal(usage.track(k, n), false, `${k}:${n}`);
  }
  usage.flush();
  assert.deepEqual(store.puts.map((p) => p.key).sort(), ['cmd:focus_mode-2', 'page:scout']);
  usage.stop();
});

test('counts are buffered until flush, then merged into one record per key', () => {
  const { usage, store } = setup();
  usage.track('page', 'scout'); usage.track('page', 'scout');
  assert.equal(store.puts.length, 0);
  usage.flush();
  usage.track('page', 'scout');
  usage.flush();
  const rec = store.list('usage');
  assert.equal(rec.length, 1);
  assert.deepEqual(rec[0].days, { '2026-12-16': 3 });
  assert.equal(rec[0].kind, 'page');
  assert.equal(rec[0].name, 'scout');
  assert.equal(rec[0].lastAt, T0);
  usage.flush(); // nothing pending: no rewrite
  assert.equal(store.puts.length, 2);
  usage.stop();
});

test('summary counts only days inside the window, sorted by count', () => {
  const { usage, at } = setup();
  at(T0 - 40 * DAY); for (let i = 0; i < 9; i++) usage.track('page', 'old');
  at(T0 - 29 * DAY); usage.track('page', 'edge'); usage.track('page', 'edge');
  at(T0 - 30 * DAY); usage.track('page', 'edge'); // one day outside a 30-day window
  at(T0); usage.track('cmd', 'focus'); usage.track('cmd', 'focus'); usage.track('cmd', 'focus');
  const s = usage.summary();
  assert.deepEqual(s.map((r) => [r.key, r.count]), [['cmd:focus', 3], ['page:edge', 2]]);
  assert.equal(s[0].kind, 'cmd');
  assert.deepEqual(usage.summary({ days: 1 }).map((r) => r.key), ['cmd:focus']);
  assert.equal(usage.summary({ days: 60 })[0].key, 'page:old');
  usage.stop();
});

test('summary includes unflushed counts', () => {
  const { usage } = setup();
  usage.track('act', 'kill');
  assert.equal(usage.summary()[0].count, 1);
  usage.stop();
});

test('unused returns keys with no uses in the window', () => {
  const { usage, at } = setup();
  at(T0 - 45 * DAY); usage.track('page', 'fleet');
  at(T0); usage.track('cmd', 'focus');
  assert.deepEqual(usage.unused(['page:fleet', 'cmd:focus', 'page:never']), ['page:fleet', 'page:never']);
  assert.deepEqual(usage.unused(['page:fleet', 'cmd:focus'], { days: 60 }), []);
  usage.stop();
});

test('flush prunes day entries older than 120 days', () => {
  const { usage, store, at } = setup();
  at(T0 - 200 * DAY); usage.track('page', 'scout');
  at(T0 - 10 * DAY); usage.track('page', 'scout');
  usage.flush();
  at(T0); usage.flush(); // nothing new, but the old day ages out
  const days = Object.keys(store.list('usage')[0].days);
  assert.deepEqual(days, ['2026-12-06']);
  usage.stop();
});

test('no unsanitised string ever reaches the store', () => {
  const { usage, store } = setup();
  const junk = ['Call Mum at 5', 'pc promise gym by friday', '<script>', 'a/b', 'C:\\Users', 'naïve', ' scout', 'scout ', 'a.b'];
  for (const k of ['page', 'act', 'cmd', 'bar', 'chat', 'feature']) for (const n of junk) usage.track(k, n);
  usage.track('bar', 'OK_name');
  usage.stop();
  const dump = JSON.stringify(store.puts);
  for (const n of junk) assert.ok(!dump.includes(n), n);
  for (const p of store.puts) {
    assert.match(p.name, /^[a-z0-9_-]{1,40}$/);
    assert.equal(p.key, `${p.kind}:${p.name}`);
    for (const d of Object.keys(p.days)) assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.deepEqual(store.puts.map((p) => p.key), ['bar:ok_name']);
});

test('the flush timer runs on its own and is unref\'d', async () => {
  const store = fakeStore();
  const usage = createUsage({ store, now: () => T0, flushMs: 5 });
  usage.track('page', 'scout');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(store.list('usage').length, 1);
  usage.stop();
});
