import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { writeCtx, readCtx } from './ctx.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'ollie-store-'));

test('put/get/patch round-trip and persistence', () => {
  const dir = tmp();
  const s = createStore(dir);
  const m = s.put('missions', { text: 'hi', status: 'planning' });
  assert.ok(m.id);
  s.patch('missions', m.id, { status: 'done' });
  assert.equal(s.get('missions', m.id).status, 'done');
  const s2 = createStore(dir);
  assert.equal(s2.get('missions', m.id).text, 'hi');
  assert.equal(s2.list('missions', (x) => x.status === 'done').length, 1);
});

test('nextNumber is monotonic across instances', () => {
  const dir = tmp();
  const a = createStore(dir);
  assert.equal(a.nextNumber(), 1);
  assert.equal(a.nextNumber(), 2);
  assert.equal(createStore(dir).nextNumber(), 3);
});

test('change events and settings defaults', () => {
  const s = createStore(tmp());
  const seen = [];
  s.on('change', (e) => seen.push(e.coll));
  s.put('chats', { role: 'user', text: 'x' });
  s.setSettings({ level: 'assist' });
  assert.deepEqual(seen, ['chats', 'settings']);
  assert.equal(s.getSettings().level, 'assist');
  assert.equal(s.getSettings().mail.clientId, undefined); // the Microsoft app id is config only (config.mjs), never a setting
  assert.match(s.getSettings().defaultCwd, /OllieProjects$/);
});

test('ctx round-trip', () => {
  const dir = tmp();
  assert.equal(readCtx(dir), null);
  writeCtx(dir, { level: 'master', away: false, port: 1, token: 't', alwaysAllow: [] });
  assert.equal(readCtx(dir).token, 't');
});

test('v2 collections exist and trim keeps the newest items', () => {
  const s = createStore(tmp());
  for (const c of ['journal', 'goals', 'commitments', 'focus', 'opportunities', 'outbox', 'wishes', 'upgrades', 'crashes', 'devices']) assert.deepEqual(s.list(c), []);
  for (let i = 0; i < 5; i++) s.put('journal', { i });
  s.trim('journal', 3);
  assert.deepEqual(s.list('journal').map((x) => x.i), [2, 3, 4]);
  const st = s.getSettings();
  for (const k of ['mind', 'coach', 'scout', 'upgrade', 'fleet', 'visuals']) assert.equal(typeof st[k], 'object');
});
