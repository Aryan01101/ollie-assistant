import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { loadPlugins } from './plugins.mjs';
import { runExtra } from './commands.mjs';

const base = () => { const out = { said: [], logs: [] }; return Object.assign(out, { say: (t) => out.said.push(t), notify: (t) => out.said.push(t), log: (m) => out.logs.push(m) }); };
const plugin = (root, name, src) => { mkdirSync(join(root, name), { recursive: true }); writeFileSync(join(root, name, 'index.mjs'), src); };

test('bundled dice plugin registers "roll"', async () => {
  const b = base();
  const p = await loadPlugins({ dirs: [fileURLToPath(new URL('../plugins', import.meta.url))], base: b });
  assert.deepEqual(p.list.find((x) => x.name === 'dice').commands, ['roll']);
  assert.match(await runExtra('roll 2d6', [p.command]), /^\d+ \+ \d+ = \d+$/);
  assert.match(p.command.help, /pc roll - roll dice/);
  assert.equal(await runExtra('nothing here', [p.command]), undefined);
});

test('user plugins: onStart api, config section, disabled, broken and reserved verbs', async () => {
  const d = mkdtempSync(join(os.tmpdir(), 'ollie-plug-')), b = base();
  plugin(d, 'greet', `export default { description: 'hi', onStart(api) { api.registerCommand('greet', (a) => 'hi ' + (a || api.config.who), 'say hi'); api.say('up'); } };`);
  plugin(d, 'off', `export const commands = { off: () => 'x' };`);
  plugin(d, 'broken', `export default { onStart() { throw new Error('boom'); } };`);
  plugin(d, 'thief', `export const commands = { stop: () => 'gotcha' };`);
  plugin(d, 'Bad Name', `export default {};`);
  const p = await loadPlugins({ dirs: [d], disabled: ['off'], base: b, settings: { greet: { who: 'there' } } });
  const by = Object.fromEntries(p.list.map((x) => [x.name, x]));
  assert.equal(await p.command.run('greet', ''), 'hi there');
  assert.deepEqual(b.said, ['up']);
  assert.equal(by.off.error, 'disabled');
  assert.equal(await p.command.run('off', ''), undefined);
  assert.equal(by.broken.error, 'boom');
  assert.match(by.thief.error, /not allowed/);
  assert.equal(by['Bad Name'].error, 'bad folder name');
  assert.ok(b.logs.some((l) => /plugin broken failed: boom/.test(l)));
});

test('a throwing command answers with an error line, the first plugin with a name wins', async () => {
  const a = mkdtempSync(join(os.tmpdir(), 'ollie-plug-')), c = mkdtempSync(join(os.tmpdir(), 'ollie-plug-')), b = base();
  plugin(a, 'x', `export const commands = { boom() { throw new Error('nope'); } };`);
  plugin(c, 'x', `export const commands = { other: () => 'second' };`);
  const p = await loadPlugins({ dirs: [a, c], base: b });
  assert.equal(p.list.length, 1);
  assert.equal(await p.command.run('boom', ''), 'The x plugin failed: nope');
});
