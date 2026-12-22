import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES } from '../ui/dashboard/pages.mjs';
import { NAV, TITLES, sectionOf } from '../ui/dashboard/hub-model.mjs';
import { knowsList, OWNER_DEFAULTS } from './knows.mjs';

test('"What Ollie knows" sits in the Ollie group right after Mind', () => {
  const ollie = NAV.find((g) => g.group === 'Ollie').items.map((s) => s.id);
  assert.equal(ollie[ollie.indexOf('mind') + 1], 'knows');
  assert.equal(TITLES.knows, 'What Ollie knows');
  assert.equal(sectionOf('knows').id, 'knows');
});

test('the page: profile form prefilled from gh, sources, read-only core, Edit and a two-click Forget, all escaped', () => {
  const groups = knowsList({ identity: 'You are <b>Ollie</b>.', settings: { scout: { location: 'Remote', queries: ['a', 'b'] } },
    goals: [{ id: 'g1', title: 'Ship it', status: 'active' }], chats: [{ id: 'c1', role: 'user', text: 'I like <script>', at: 1 }],
    commitments: [{ id: 'p1', text: 'Send the report', status: 'open' }] });
  const html = PAGES.knows({ knows: { owner: { ...OWNER_DEFAULTS, timezone: 'Europe/London' }, ghLogin: 'octo', groups } }, {});
  assert.match(html, /form data-form="owner"/);
  assert.match(html, /name="github" maxlength="40" value="octo"/);
  assert.match(html, /name="timezone" maxlength="60" value="Europe\/London" placeholder="Europe\/London"/);
  assert.doesNotMatch(html, /type="date"/, 'no date fields in the profile');
  assert.match(html, /Empty timezone uses this PC/);
  assert.match(html, /You are &#60;b&#62;Ollie&#60;\/b&#62;\.[\s\S]*core\/identity\.md[\s\S]*Read-only/);
  assert.doesNotMatch(html, /<script>|<b>Ollie/);
  assert.match(html, /<details class="menu"><summary class="btn">Forget<\/summary>[\s\S]*?data-act="knows" data-op="forget" data-key="chat:c1"/);
  assert.match(html, /data-key="goal:g1"[\s\S]*?Drop this goal|Drop this goal[\s\S]*?data-key="goal:g1"/);
  assert.match(html, /href="#goal" class="link" data-goal="g1">Edit/);
  assert.match(html, /form data-form="knowsEdit" data-key="set:queries"><label class="field">Searches the scout runs<textarea name="value" rows="4" maxlength="4000">a\nb</);
  assert.doesNotMatch(html, /data-key="promise:p1"/, 'promises are not forgettable here');
  assert.match(PAGES.knows({}, {}), /not connected yet/);
});
