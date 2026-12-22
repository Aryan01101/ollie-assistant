// Invariant: enforcement (nags, blocking) can always be paused by the stop phrase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createStop, normalise, BUILTIN_STOP, STAND_DOWN_MS, safeCoachPatch } from './stop.mjs';

const T0 = Date.parse('2026-12-16T10:00:00');
function setup(coach = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-stop-'));
  const store = createStore(dir);
  store.setSettings({ coach: { ...store.getSettings().coach, ...coach } });
  return { dir, store, stop: createStop({ store, now: () => T0 }) };
}

test('built-in phrase works with no custom phrase and with coach disabled', () => {
  for (const coach of [{ stopPhraseHash: null }, { enabled: false }]) {
    const { store, stop } = setup(coach);
    assert.match(stop.check('Ollie, stand down!'), /Standing down until \d\d:\d\d/);
    assert.equal(store.getSettings().coach.stopUntil, T0 + STAND_DOWN_MS);
    assert.equal(stop.active(), true);
  }
  assert.equal(BUILTIN_STOP, 'ollie stand down');
});

test('pc prefix is ignored; unrelated text is not the phrase', () => {
  const { stop } = setup();
  assert.notEqual(stop.check('pc ollie stand down'), '');
  assert.equal(setup().stop.check('ollie stand down the server'), '');
  assert.equal(setup().stop.check(''), '');
  assert.equal(setup().stop.check(undefined), '');
});

test('normalise: case, NFKC, punctuation, spaces', () => {
  assert.equal(normalise('  ＯＬＬＩＥ,   Stand-Down!! '), 'ollie stand down');
});

test('custom phrase matches after normalisation; a wrong phrase does not', () => {
  const s2 = setup();
  assert.equal(s2.stop.setPhrase('pineapple on the roof'), true);
  assert.notEqual(s2.stop.check('  Pineapple, ON the roof! '), '');
  const s3 = setup(); s3.stop.setPhrase('pineapple on the roof');
  assert.equal(s3.stop.check('pineapple on the floor'), '');
  assert.equal(s3.stop.active(), false);
  // the built-in phrase keeps working next to a custom one
  assert.notEqual(s3.stop.check('ollie stand down'), '');
});

test('setPhrase rejects empty and short phrases', () => {
  const { store, stop } = setup();
  for (const bad of ['', '   ', 'stop', 'please stop', '!!! ??? ...']) assert.equal(stop.setPhrase(bad), false);
  assert.equal(store.getSettings().coach.stopPhraseHash, null);
});

test('settings hold only the hash, never the phrase', () => {
  const { dir, store, stop } = setup();
  stop.setPhrase('Secret Banana Phrase');
  const h = store.getSettings().coach.stopPhraseHash;
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(readFileSync(join(dir, 'settings.json'), 'utf8').toLowerCase(), /banana/);
});

test('standDown and active follow the clock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-stop-'));
  const store = createStore(dir);
  let t = T0;
  const stop = createStop({ store, now: () => t });
  assert.equal(stop.active(), false);
  stop.standDown();
  t += STAND_DOWN_MS - 1; assert.equal(stop.active(), true);
  t += 1; assert.equal(stop.active(), false);
});

test('coachSave cannot clear the stop phrase or end a stand-down', () => {
  const p = safeCoachPatch({ stopPhraseHash: null, stopUntil: 0, focusMin: 30, enabled: false, evil: 1 });
  assert.deepEqual(p, { focusMin: 30, enabled: false });
  assert.deepEqual(safeCoachPatch(null), {});
});

test('nothing exported can remove the built-in phrase', async () => {
  const mod = await import('./stop.mjs');
  assert.deepEqual(Object.keys(mod).sort(), ['BUILTIN_STOP', 'STAND_DOWN_MS', 'createStop', 'normalise', 'safeCoachPatch']);
  assert.throws(() => { mod.BUILTIN_STOP = 'x'; });
  const { stop } = setup();
  assert.deepEqual(Object.keys(stop).sort(), ['active', 'check', 'setPhrase', 'standDown']);
});
