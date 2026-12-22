import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVision } from './vision.mjs';

const make = (over = {}) => {
  const calls = { capture: 0, describe: 0, glances: [] };
  const v = createVision({
    capture: async () => { calls.capture++; return 'png64'; },
    foregroundTitle: async () => 'Untitled - Notepad',
    describe: async () => `line ${++calls.describe}`,
    isPaused: () => false,
    blockApps: ['bank', 'WhatsApp'],
    onGlance: (l) => calls.glances.push(l),
    ...over,
  });
  return { v, calls };
};

test('blocked foreground title (case-insensitive) → no capture, no describe', async () => {
  const { v, calls } = make({ foregroundTitle: async () => 'WHATSAPP - Chat' });
  await v.glance();
  assert.equal(calls.capture, 0);
  assert.equal(calls.describe, 0);
  assert.deepEqual(v.last(), []);
});

test('isPaused → no describe call', async () => {
  const { v, calls } = make({ isPaused: () => true });
  await v.glance();
  assert.equal(calls.describe, 0);
});

test('a glance describes, calls onGlance, and last() keeps only 20', async () => {
  const { v, calls } = make();
  for (let i = 0; i < 25; i++) await v.glance();
  assert.equal(calls.glances[0], 'line 1');
  assert.equal(v.last().length, 20);
  assert.equal(v.last().at(-1), 'line 25');
  assert.equal(v.last()[0], 'line 6');
});

test('a failing describe (model missing) is quiet', async () => {
  const { v } = make({ describe: async () => { throw new Error('model not found'); } });
  await v.glance();
  assert.deepEqual(v.last(), []);
});
