import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore, DEFAULT_SETTINGS } from './store.mjs';
import { createMind } from './mind.mjs';
import { createKnows, knowsList, checkOwner, OWNER_DEFAULTS } from './knows.mjs';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-knows-'));
  const store = createStore(dir);
  const mind = createMind({ store, chat: async () => '{}' });
  const knows = createKnows({ store, mind: () => mind, goalSave: mind.handlers.goalSave, identity: () => '# Ollie\nYou are Ollie, a careful helper.', ghLogin: async () => 'octo' });
  return { dir, store, mind, knows };
}
const keys = (k) => k.list().flatMap((g) => g.items.map((i) => i.key));

test('store.remove deletes one record for good and says when it was not there', () => {
  const { dir, store } = setup();
  const a = store.put('chats', { role: 'user', text: 'a' });
  store.put('chats', { role: 'user', text: 'b' });
  assert.equal(store.remove('chats', a.id), true);
  assert.equal(store.remove('chats', a.id), false);
  assert.deepEqual(createStore(dir).list('chats').map((c) => c.text), ['b']);
});

test('the list names every source; identity and promises are read-only', () => {
  const { store, knows } = setup();
  store.setSettings({ scout: { ...store.getSettings().scout, location: 'Leeds' } });
  const g = store.put('goals', { title: 'Ship demo-app', status: 'active', notes: 'beta is out', seed: true, updatedAt: 5 });
  store.put('chats', { role: 'user', text: 'I move to Leeds in January', at: 1 });
  store.put('chats', { role: 'ollie', text: 'Noted.', at: 2 });
  store.put('journal', { kind: 'thought', text: 'The owner wants to run a 10k.', at: 3 });
  store.put('journal', { kind: 'skipped', text: 'busy', at: 4 });
  store.put('commitments', { text: 'Send the CV', status: 'open', createdAt: 6 });
  const groups = knows.list(), items = groups.flatMap((x) => x.items);
  assert.deepEqual(groups.map((x) => x.title), ['Who Ollie is', 'Your goals', 'About you', 'Promises', 'What you told Ollie in chat', 'Ollie’s journal']);
  assert.equal(items.find((i) => i.key === 'identity').text, 'You are Ollie, a careful helper.');
  assert.ok(items.find((i) => i.key === 'identity').locked);
  assert.match(items.find((i) => i.key === `goal:${g.id}`).text, /Ship demo-app · Note: beta is out/);
  assert.equal(items.filter((i) => i.key.startsWith('chat:')).length, 1, 'only what the owner said');
  assert.equal(items.filter((i) => i.key.startsWith('journal:')).length, 1, 'skips are not memory');
  assert.ok(items.find((i) => i.key.startsWith('promise:')).locked);
  assert.match(items.find((i) => i.key === 'set:location').text, /Leeds/);
  assert.equal(knows.forget('identity').error.includes('protected core'), true);
  assert.match(knows.forget(items.find((i) => i.key.startsWith('promise:')).key).error, /protected core/);
});

test('forget goes through the owner: chat removed, journal through the mind, goal dropped, setting back to default', () => {
  const { store, knows, mind } = setup();
  const c = store.put('chats', { role: 'user', text: 'my bank PIN is 1234' });
  const j = store.put('journal', { kind: 'thought', text: 'private thought' });
  const g = store.put('goals', { title: 'Old goal', status: 'active', progress: 0, notes: '' });
  let removedVia = '';
  const forget = mind.forget; mind.forget = (id) => { removedVia = id; return forget(id); };
  assert.match(knows.forget(`chat:${c.id}`), /^Forgotten: my bank PIN/);
  assert.match(knows.forget(`journal:${j.id}`), /^Forgotten/);
  assert.equal(removedVia, j.id);
  assert.match(knows.forget(`goal:${g.id}`), /^Dropped/);
  assert.equal(store.get('goals', g.id).status, 'dropped');
  assert.ok(!keys(knows).includes(`goal:${g.id}`));
  assert.equal(store.list('chats').length, 0);
  assert.equal(store.list('journal').length, 0);
  assert.equal(knows.edit('set:location', 'Bristol'), 'Saved: where the scout looks.');
  assert.match(knows.forget('set:location'), /default/);
  assert.equal(store.getSettings().scout.location, DEFAULT_SETTINGS.scout.location);
  assert.match(knows.forget('set:quietHours').error, /not forgotten/);
  assert.match(knows.forget('chat:nope').error, /no longer/);
});

test('edit validates and keeps the other keys of the setting', () => {
  const { store, knows } = setup();
  assert.equal(knows.edit('set:queries', 'robotics\nopen data, climate'), 'Saved: searches the scout runs.');
  assert.deepEqual(store.getSettings().scout.queries, ['robotics', 'open data', 'climate']);
  assert.equal(store.getSettings().scout.jobsEveryH, 24);
  assert.match(knows.edit('set:location', 'x'.repeat(81)).error, /80/);
  assert.match(knows.edit('set:quietHours', '1').error, /own page/);
  assert.match(knows.edit('goal:x', 'y').error, /own page/);
});

test('owner profile: validated, defaults to this PC timezone, prefilled from the gh login', async () => {
  const { store, knows } = setup();
  assert.deepEqual(await knows.handlers.getKnows().then((k) => [k.owner, k.ghLogin]), [OWNER_DEFAULTS, 'octo']);
  assert.equal(checkOwner({ github: 'bad--name' }).error.includes('GitHub'), true);
  assert.match(checkOwner({ timezone: 'Mars/Base' }).error, /Unknown timezone/);
  assert.match(checkOwner({ name: 'x'.repeat(81) }).error, /80/);
  assert.equal(knows.ownerSave({ name: ' Sam Example ', github: '@octo-cat', timezone: 'Europe/London' }), 'Profile saved.');
  assert.deepEqual(store.getSettings().owner, { name: 'Sam Example', github: 'octo-cat', timezone: 'Europe/London' });
  assert.equal((await knows.handlers.getKnows()).ghLogin, '', 'no gh call once the login is saved');
  assert.equal(knows.handlers.knowsAction('nuke', 'x').error, 'Unknown action.');
});

test('pc forget <words> lists numbered matches; pc forget <n> forgets that one only', () => {
  const { store, knows } = setup();
  store.put('chats', { role: 'user', text: 'my sister lives in Bristol' });
  store.put('chats', { role: 'user', text: 'Bristol trip next week' });
  store.put('chats', { role: 'user', text: 'pc forget bristol' }); // the command itself is in the chat log
  const run = (a) => knows.command.run('forget', a);
  assert.equal(knows.command.run('goals', ''), undefined);
  assert.match(run(''), /pc forget <words>/);
  const listed = run('bristol');
  assert.match(listed, /^Found 2:\n1\. \[Chat\] Bristol trip next week\n2\. \[Chat\] my sister lives in Bristol\nReply pc forget <n>/);
  assert.match(run('2'), /^Forgotten: my sister/);
  assert.match(run('2'), /no 2 on the last list/);
  assert.deepEqual(store.list('chats').map((c) => c.text), ['Bristol trip next week', 'pc forget bristol']);
  assert.match(run('bitcoin'), /^Nothing remembered matches "bitcoin"/);
});

test('knowsList with nothing still shows who Ollie is and the settings about you', () => {
  const g = knowsList({});
  assert.deepEqual(g.map((x) => x.title), ['Who Ollie is', 'About you']);
});
