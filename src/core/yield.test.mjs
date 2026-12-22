import test from 'node:test';
import assert from 'node:assert/strict';
import { yieldReason, createYield, RESUME_AFTER_MS, MIN_FREE_GB } from './yield.mjs';

test('heavy apps and games trigger a yield; idle PC does not', () => {
  const heavy = ['blender.exe'];
  assert.match(yieldReason({ procs: [{ name: 'blender.exe' }], heavy }), /blender/);
  assert.match(yieldReason({ procs: [{ name: 'BLENDER.EXE' }], heavy }), /blender/i);
  assert.equal(yieldReason({ procs: [{ name: 'blender.exe' }], heavy: [], freeGb: 20 }), '');
  assert.match(yieldReason({ procs: [{ name: 'Game.exe', path: 'D:\\SteamLibrary\\steamapps\\common\\X\\Game.exe' }], games: ['steamapps\\common\\'] }), /game/);
  assert.match(yieldReason({ procs: [{ name: 'game.exe' }], games: ['game.exe'] }), /game/);
  assert.equal(yieldReason({ procs: [{ name: 'notepad.exe' }], freeGb: 20 }), '');
  assert.equal(yieldReason({ procs: [{ name: 'GameLauncher.exe' }, { name: 'steamwebhelper.exe' }], games: ['GameLauncher.exe', 'steamwebhelper.exe'], freeGb: 20 }), '');
});

test('low RAM and a GPU busy with other apps trigger a yield', () => {
  assert.match(yieldReason({ freeGb: MIN_FREE_GB - 0.5 }), /GB RAM free/);
  assert.match(yieldReason({ freeGb: 20, gpuBusyByOthers: true }), /GPU/);
});

test('yield starts at once and ends only after a clear spell', () => {
  let t = 0;
  const y = createYield({ now: () => t });
  assert.equal(y.update('blender.exe is running'), 'start');
  assert.equal(y.get().on, true);
  t = 1000; assert.equal(y.update(''), '');
  t = 1000 + RESUME_AFTER_MS - 1; assert.equal(y.update(''), '');
  t = 2000 + RESUME_AFTER_MS; assert.equal(y.update(''), 'end');
  assert.equal(y.get().on, false);
});

test('a busy reading resets the clear spell', () => {
  let t = 0;
  const y = createYield({ now: () => t });
  y.update('low RAM'); t = 1000; y.update('');
  t = 1000 + RESUME_AFTER_MS / 2; y.update('low RAM');
  t = 1000 + RESUME_AFTER_MS + 10; assert.equal(y.update(''), '');
  assert.equal(y.get().on, true);
});
