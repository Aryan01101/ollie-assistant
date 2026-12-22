import test from 'node:test';
import assert from 'node:assert/strict';
import { PERSONA, say, suggestNext } from './persona.mjs';
import { config } from './config.mjs';

const facts = 'Session 3 finished: build took 12 min, 247 tests green.';
const reply = (text) => async () => text;

test('say: voiced line kept when every number survives', async () => {
  const out = 'Session 3 is done! 12 min build, 247 tests green 🎉';
  assert.equal(await say(facts, { chat: reply(out) }), out);
});

test('say: falls back when a number is dropped or changed', async () => {
  assert.equal(await say(facts, { chat: reply('Session 3 done, 12 min, all tests green') }), facts);
  // 47 is not 247: digits inside a bigger number don't count
  assert.equal(await say(facts, { chat: reply('Session 3 done in 12 min, 1247 tests') }), facts);
});

test('say: busy (flag or function), error and empty output fall back', async () => {
  let called = false;
  const spy = async () => { called = true; return 'x'; };
  assert.equal(await say(facts, { chat: spy, busy: true }), facts);
  assert.equal(await say(facts, { chat: spy, busy: async () => true }), facts);
  assert.equal(called, false);
  assert.equal(await say(facts, { chat: async () => { throw new Error('timeout'); } }), facts);
  assert.equal(await say(facts, { chat: reply('   ') }), facts);
  assert.equal(await say(facts), facts);
});

test('say: sends the persona, the local chat model and think:false', async () => {
  let args;
  await say('hi', { chat: async (...a) => { args = a; return 'hey'; } });
  assert.equal(args[0], config.models.local.chat);
  assert.ok(PERSONA.startsWith(`You are ${config.assistant.name},`));
  assert.ok(args[1][0].content.startsWith(PERSONA));
  assert.deepEqual(args[2], { think: false });
});

test('suggestNext: model line, or a fallback on error/busy', async () => {
  assert.equal(await suggestNext({ did: 'build' }, { chat: reply('Ship it, then grab a coffee.') }), 'Ship it, then grab a coffee.');
  const fb = await suggestNext({ did: 'build' }, { chat: async () => { throw new Error('down'); } });
  assert.match(fb, /something else/);
  assert.equal(await suggestNext({ did: 'build' }, { chat: reply('x'), busy: true }), fb);
});
