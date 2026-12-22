import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createInbox } from './inbox.mjs';

const mailOf = (id, at, subject) => ({ id, subject, from: `${id}@x.com`, fromName: id.toUpperCase(), receivedDateTime: at, bodyPreview: subject });

function setup(batches) {
  const store = createStore(mkdtempSync(join(tmpdir(), 'ollie-inbox-')));
  const told = [], drafts = [], sinces = [];
  let t = Date.parse('2026-12-15T10:00:00Z');
  const mail = {
    listNew: async (since) => { sinces.push(since); return batches.shift() ?? []; },
    createReplyDraft: async (id, text) => drafts.push([id, text]),
  };
  // Subject decides the level, like a model would.
  const chat = async (_m, msgs) => {
    const u = msgs.at(-1).content;
    if (u.includes('trusted')) return JSON.stringify({ body: 'Sure, Friday works.' });
    return JSON.stringify({ level: /URGENT/.test(u) ? 'urgent' : /promo/.test(u) ? 'ignore' : 'normal', summary: 'sum' });
  };
  const inbox = createInbox({ mail, store, chat, tell: (text, o = {}) => told.push({ text, urgent: !!o.urgent }), now: () => t });
  return { store, told, drafts, sinces, inbox, advance: (ms) => { t += ms; } };
}

test('poll: urgent told at once, normal digested hourly, ignore stored quietly, lastSeen advances', async () => {
  const s = setup([
    [mailOf('b', '2026-12-15T09:50:00Z', 'URGENT server down'), mailOf('a', '2026-12-15T09:40:00Z', 'lunch?'), mailOf('c', '2026-12-15T09:45:00Z', 'promo')],
    [mailOf('a', '2026-12-15T09:40:00Z', 'lunch?'), mailOf('d', '2026-12-15T10:02:00Z', 'notes')],
    [],
  ]);
  await s.inbox.poll();
  assert.equal(s.sinces[0], '2026-12-15T09:00:00.000Z'); // first run looks back one hour only
  assert.deepEqual(s.told.map((x) => x.urgent), [true, false]);
  assert.match(s.told[0].text, /Urgent mail from B: sum/);
  assert.match(s.told[1].text, /1 new mail:\n- A: sum/);
  assert.equal(s.store.getSettings().mail.lastSeen, '2026-12-15T09:50:00Z');

  s.advance(5 * 60_000);
  await s.inbox.poll(); // 'a' again is skipped; 'd' waits for the hourly digest
  assert.equal(s.sinces[1], '2026-12-15T09:50:00Z');
  assert.equal(s.store.list('mail').length, 4);
  assert.equal(s.told.length, 2);

  s.advance(60 * 60_000);
  await s.inbox.poll();
  assert.match(s.told[2].text, /1 new mail:\n- D: sum/);
  assert.deepEqual(s.inbox.latest(2).map((m) => m.id), ['d', 'b']);
});

test('draft writes the reply through draftText and createReplyDraft', async () => {
  const s = setup([]);
  await s.inbox.draft(mailOf('x', '2026-12-15T09:00:00Z', 'meet?'), 'say friday is fine');
  assert.deepEqual(s.drafts, [['x', 'Sure, Friday works.']]);
});

test('poll: a burst of more than one page (25) is read over the next polls, none lost', async () => {
  const all = Array.from({ length: 30 }, (_, i) => mailOf(`m${i}`, new Date(Date.parse('2026-12-15T09:30:00Z') + i * 1000).toISOString(), 'hi'));
  const { store } = setup([]);
  const pages = [];
  // Like Graph: receivedDateTime ge since, oldest first, one page of 25.
  const inbox = createInbox({ store, tell: () => {}, now: () => Date.parse('2026-12-15T10:00:00Z'),
    chat: async () => JSON.stringify({ level: 'normal', summary: 'sum' }),
    mail: { listNew: async (since) => { pages.push(since); return all.filter((m) => m.receivedDateTime >= since).slice(0, 25); } } });
  await inbox.poll();
  assert.equal(store.list('mail').length, 25);
  await inbox.poll();
  assert.equal(store.list('mail').length, 30);
  assert.equal(pages[1], all[24].receivedDateTime);
});
