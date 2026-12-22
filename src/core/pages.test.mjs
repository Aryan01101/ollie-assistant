import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES, plural, goalRing } from '../ui/dashboard/pages.mjs';

test('plural grammar; model text in chat and the report goes through the shared prose()', () => {
  assert.equal(plural(1, 'device'), '1 device');
  assert.equal(plural(2, 'entry', 'entries'), '2 entries');
  const chat = PAGES.chat({ state: { chats: [{ role: 'ollie', text: '**Two** running <img src=x>', at: 1 }] } }, {});
  assert.match(chat, /class="prose"><p><b>Two<\/b> running &lt;img/);
  assert.doesNotMatch(chat, /<img/);
});

test('settings toggles are named switches that show their state; goal titles are not sliced', () => {
  const html = PAGES.settings({ state: { settings: { mind: { enabled: true }, tools: { screen: false } } } }, {});
  assert.match(html, /role="switch" aria-checked="true" aria-label="Mind" checked data-stream="mind"/);
  assert.match(html, /role="switch" aria-checked="false" aria-label="See screen" data-tool="screen"/);
  const long = 'A goal title much longer than seventeen characters';
  assert.match(goalRing({ id: 'g', title: long, progress: 1 }, 0), new RegExp(`class="trunc">${long}<`));
});

test('settings: "Look at my screen when I ask" is on unless turned off', () => {
  assert.match(PAGES.settings({ state: { settings: {} } }, {}), /role="switch" aria-checked="true" aria-label="Look at my screen when I ask" checked data-stream="look"/);
  assert.match(PAGES.settings({ state: { settings: { look: { enabled: false } } } }, {}), /aria-checked="false" aria-label="Look at my screen when I ask" data-stream="look"/);
});

test('every input pattern is a valid regex under the v flag (Chromium ignores an invalid one, so the field goes unchecked)', () => {
  const D = { now: Date.now(), github: { status: { loggedIn: true }, projects: [], repos: [] }, knows: { owner: {}, groups: [] } };
  const pats = Object.values(PAGES).flatMap((p) => [...String(p(D, {})).matchAll(/pattern="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(pats.length >= 2);
  for (const p of pats) assert.doesNotThrow(() => new RegExp(`^(?:${p})$`, 'v'), p);
  assert.match(PAGES.github(D, {}), /pattern="[^"]+"/);
});

test('fleet and system: correct plurals, no placeholder stats, a legend with labels', () => {
  assert.match(PAGES.fleet({ fleet: { enabled: true, devices: [{ name: 'mac', platform: 'darwin', version: '1', status: 'ok', lastSeen: 1 }] } }), />1 device</);
  const sys = PAGES.system({ state: { usage: { tasks: 1, tokens: 500, costUsd: 0.1 } } }, {});
  assert.match(sys, /1 task · 500 tokens/);
  assert.doesNotMatch(sys, /0k tokens|1 tasks/);
  for (const l of ['CPU', 'GPU', 'RAM']) assert.match(sys, new RegExp(`class="swatch"[^]*?</svg>${l}</li>`));
});

test('settings: Phone and other devices shows the URL and fingerprint and a Copy token button, never the token', () => {
  const D = { state: { settings: {} }, remote: { url: 'https://192.168.1.5:47821/app', fingerprint: 'AB:CD', lan: true, running: true } };
  const html = PAGES.settings(D, {});
  assert.match(html, /Phone and other devices/);
  assert.match(html, /https:\/\/192\.168\.1\.5:47821\/app/);
  assert.match(html, /AB:CD/);
  assert.match(html, /data-act="copyToken"/);
  assert.match(PAGES.settings({ ...D, remote: { ...D.remote, lan: false, url: 'http://127.0.0.1:47821/app' } }, {}), /Only this PC can reach it/);
  assert.doesNotMatch(PAGES.settings({ state: { settings: {} } }, {}), /Phone and other devices/);
  const pub = PAGES.settings({ ...D, remote: { ...D.remote, lan: false, public: true, url: 'https://pc.vpn.example/app' } }, {});
  assert.match(pub, /https:\/\/pc\.vpn\.example\/app/);
  assert.match(pub, /through your VPN, at home or away/);
  assert.doesNotMatch(pub, /Only this PC/);
});

test('a page whose feature is off in config.json says so in one line; Plugins lists commands with the configured prefix', () => {
  const D = { config: { features: { scout: false }, assistant: { commandPrefix: 'ok' } }, scout: { opportunities: [] },
    plugins: [{ name: 'dice', description: 'Rolls dice', commands: ['roll'], error: '' }, { name: 'broken', description: '', commands: [], error: 'boom <b>' }] };
  for (const r of ['scout', 'outreach', 'inbox']) assert.match(PAGES[r](D, {}), /Turned off in config\.json \(features\.scout\)/);
  assert.doesNotMatch(PAGES.mind(D, {}), /Turned off/);
  const html = PAGES.plugins(D, {});
  assert.match(html, /Rolls dice · ok roll/);
  assert.match(html, /Not loaded: boom &#60;b&#62;/);
  assert.match(html, /only code you trust/);
});
