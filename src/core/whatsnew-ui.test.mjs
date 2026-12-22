import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PAGES, whatsNewCard, WHATS_NEW, GUIDE_COMMANDS } from '../ui/dashboard/pages.mjs';
import { esc } from '../ui/dashboard/hub-model.mjs';

const D = (settings) => ({ now: 0, state: settings === undefined ? {} : { settings } });

test('What\'s new shows once per release: until dismissed, and again for a new version', () => {
  const html = whatsNewCard(D({}));
  const lines = html.match(/class="item /g) || [];
  assert.ok(lines.length >= 5 && lines.length <= 7, `${lines.length} lines`);
  // The owner's first three actions, in order.
  const first = [...html.matchAll(/<div class="item [^]*?<\/div><\/div>/g)].slice(0, 3).map((m) => m[0]);
  assert.match(first[0], /name and timezone[^]*href="#knows"/);
  assert.match(first[1], /Phone and other devices[^]*href="#settings"/);
  assert.match(first[2], /<kbd>pc when 10:00<\/kbd>/);
  assert.match(html, /data-act="whatsNew"/);
  assert.equal(whatsNewCard(D({ whatsNewSeen: WHATS_NEW })), '', 'hidden after Dismiss');
  assert.notEqual(whatsNewCard(D({ whatsNewSeen: '2026-01-01' })), '', 'a new release shows it again');
  assert.equal(whatsNewCard(D()), '', 'not shown before settings load (no flash for someone who dismissed it)');
});

test('the Guide documents every new pc command word for word from command.help in src/core', () => {
  const dir = new URL('./', import.meta.url);
  const src = readdirSync(dir).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n').replace(/\\'/g, '\'');
  const html = PAGES.guide({});
  for (const [, rows] of GUIDE_COMMANDS) for (const [cmd, what] of rows) {
    assert.ok(src.includes(`${cmd} - ${what}`), `not in any help: ${cmd} - ${what}`);
    assert.ok(html.includes(esc(cmd)), `not on the Guide: ${cmd}`);
  }
  for (const w of ['today', 'did', 'skip', 'later', 'busy', 'free', 'when', 'next', 'level', 'claim', 'forget'])
    assert.match(html, new RegExp(`pc ${w}\\b`), w);
  assert.match(html, /<table class="cmdtable">/);
});
