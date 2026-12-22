import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { loadConfig, merge, DEFAULTS } from './config.mjs';

const tmp = () => mkdtempSync(join(os.tmpdir(), 'ollie-cfg-'));

test('no file: defaults, data under LOCALAPPDATA, projects under home', () => {
  const d = tmp();
  const c = loadConfig({ env: { APPDATA: d, LOCALAPPDATA: join(d, 'L') } });
  assert.equal(c.assistant.name, 'Ollie');
  assert.equal(c.features.whatsapp, false);
  assert.equal(c.microsoft.clientId, '');
  assert.equal(c.file, join(d, 'Ollie', 'config.json'));
  assert.equal(c.paths.data, join(d, 'L', 'Ollie', 'data'));
  assert.equal(c.paths.projects, join(os.homedir(), 'OllieProjects'));
  assert.equal(c.paths.plugins, join(d, 'Ollie', 'plugins'));
  assert.deepEqual(c.problems, []);
});

test('user file deep-merges; wrong types and unknown keys are dropped and reported', () => {
  const d = tmp(), f = join(d, 'c.json');
  writeFileSync(f, '\uFEFF' + JSON.stringify({ assistant: { name: 'Jarvis', hotkey: 5, nope: 1 }, features: { whatsapp: true },
    models: { tiers: { best: 'smart' } }, myplugin: { x: 1 } }));
  const c = loadConfig({ env: { OLLIE_CONFIG: f } });
  assert.equal(c.assistant.name, 'Jarvis');
  assert.equal(c.assistant.hotkey, 'Control+Space');
  assert.equal(c.features.whatsapp, true);
  assert.equal(c.features.mind, true);
  assert.deepEqual(c.models.tiers, { best: 'smart' });
  assert.deepEqual(c.myplugin, { x: 1 }); // plugin sections pass through
  assert.deepEqual(c.problems, ['assistant.hotkey: expected string', 'assistant.nope: unknown key']);
});

test('OLLIE_DATA_DIR beats folders.dataDir; bad JSON keeps defaults', () => {
  const d = tmp(), f = join(d, 'c.json');
  writeFileSync(f, JSON.stringify({ folders: { dataDir: 'X:\\d', projectsDir: 'X:\\p' } }));
  assert.equal(loadConfig({ env: { OLLIE_CONFIG: f } }).paths.data, 'X:\\d');
  assert.equal(loadConfig({ env: { OLLIE_CONFIG: f, OLLIE_DATA_DIR: 'Y:\\d' } }).paths.data, 'Y:\\d');
  assert.equal(loadConfig({ env: { OLLIE_CONFIG: f } }).paths.projects, 'X:\\p');
  writeFileSync(f, '{ broken');
  const c = loadConfig({ env: { OLLIE_CONFIG: f } });
  assert.equal(c.assistant.name, 'Ollie');
  assert.match(c.problems[0], /not valid JSON/);
});

test('merge never mutates the defaults', () => {
  merge(DEFAULTS, { yield: { heavyApps: ['x.exe'] } });
  assert.deepEqual(DEFAULTS.yield.heavyApps, []);
});

test('config.example.json only uses known keys of the right type', () => {
  const ex = JSON.parse(readFileSync(new URL('../../config.example.json', import.meta.url), 'utf8'));
  const problems = [];
  merge(DEFAULTS, ex, '', problems);
  assert.deepEqual(problems, []);
  for (const k of Object.keys(DEFAULTS)) assert.ok(k in ex, `example documents ${k}`);
});
