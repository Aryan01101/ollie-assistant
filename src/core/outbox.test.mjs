import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import * as mod from './outbox.mjs';

const { createOutbox, code } = mod;

function setup({ email = async () => 'sent', linkedin = async () => 'copied', rewrite = async (t, i) => `${t} (${i})` } = {}) {
  const store = createStore(mkdtempSync(join(tmpdir(), 'outbox-')));
  const sent = [];
  const senders = {
    email: async (d) => { sent.push(['email', d.text]); return email(d); },
    linkedin: async (d) => { sent.push(['linkedin', d.text]); return linkedin(d); },
  };
  const ob = createOutbox({ store, senders, rewrite, now: () => 1000 });
  return { store, sent, ob };
}
const TO = { name: 'Ann Lee', role: 'Manager', company: 'Acme', email: 'ann@acme.com' };
const mk = (ob, extra = {}) => ob.create({ channel: 'email', to: TO, why: 'Hiring MCP security', subject: 'Hello', text: 'Hi Ann, v1', ...extra });

test('approve with the exact rendered text sends once, with that text', async () => {
  const s = setup();
  const d = mk(s.ob);
  assert.equal(d.status, 'draft');
  assert.equal(d.history[0].kind, 'draft');
  assert.equal(await s.ob.approve(d.id, { text: 'Hi Ann, v1', via: 'dashboard' }), 'sent');
  assert.deepEqual(s.sent, [['email', 'Hi Ann, v1']]);
  const after = s.store.get('outbox', d.id);
  assert.equal(after.status, 'sent');
  assert.equal(after.via, 'dashboard');
  assert.equal(after.sentAt, 1000);
  assert.equal(await s.ob.approve(d.id, { text: 'Hi Ann, v1', via: 'dashboard' }), 'already sent');
  assert.equal(s.sent.length, 1);
});

test('different text sends nothing', async () => {
  const s = setup();
  const d = mk(s.ob);
  assert.match(await s.ob.approve(d.id, { text: 'Hi Ann, v1 ', via: 'dashboard' }), /^changed/);
  assert.match(await s.ob.approve(d.id, { via: 'dashboard' }), /^changed/);
  assert.deepEqual(s.sent, []);
  assert.equal(s.store.get('outbox', d.id).status, 'draft');
});

test('a revise after rendering makes the old text fail; the new text then works', async () => {
  const s = setup();
  const d = mk(s.ob);
  const oldCode = code(d.text);
  await s.ob.revise(d.id, 'shorter');
  const cur = s.store.get('outbox', d.id);
  assert.equal(cur.text, 'Hi Ann, v1 (shorter)');
  assert.equal(cur.status, 'draft');
  assert.equal(cur.history.at(-1).kind, 'revise');
  assert.match(await s.ob.approve(d.id, { text: 'Hi Ann, v1', via: 'dashboard' }), /^changed/);
  assert.match(await s.ob.approve(d.id, { code: oldCode, via: 'whatsapp' }), /^changed/);
  assert.deepEqual(s.sent, []);
  assert.equal(await s.ob.approve(d.id, { text: cur.text, via: 'dashboard' }), 'sent');
  assert.deepEqual(s.sent, [['email', 'Hi Ann, v1 (shorter)']]);
});

test('WhatsApp code: wrong sends nothing, right sends; code is 4 hex of sha256', async () => {
  const s = setup();
  const d = mk(s.ob);
  const c = code(d.text);
  assert.match(c, /^[0-9a-f]{4}$/);
  assert.equal(c, s.ob.code(d.text));
  const wrong = c === '0000' ? '0001' : '0000';
  assert.match(await s.ob.approve(d.id, { code: wrong, via: 'whatsapp' }), /^changed/);
  // A code only counts from WhatsApp, the exact text only from the dashboard.
  assert.match(await s.ob.approve(d.id, { code: c, via: 'dashboard' }), /^changed/);
  assert.match(await s.ob.approve(d.id, { text: d.text, via: 'whatsapp' }), /^changed/);
  assert.deepEqual(s.sent, []);
  assert.equal(await s.ob.approve(d.id, { code: c.toUpperCase(), via: 'whatsapp' }), 'sent');
  assert.equal(s.store.get('outbox', d.id).via, 'whatsapp');
});

test('two approves at once send once', async () => {
  let release;
  const s = setup({ email: () => new Promise((r) => { release = () => r('saved_draft'); }) });
  const d = mk(s.ob);
  const a = s.ob.approve(d.id, { text: d.text, via: 'dashboard' });
  const b = await s.ob.approve(d.id, { text: d.text, via: 'dashboard' });
  assert.equal(b, 'already sending');
  release();
  assert.equal(await a, 'saved_draft');
  assert.equal(s.sent.length, 1);
});

test('a rejected draft cannot be approved or edited', async () => {
  const s = setup();
  const d = mk(s.ob);
  s.ob.reject(d.id);
  assert.equal(s.store.get('outbox', d.id).status, 'rejected');
  assert.equal(await s.ob.approve(d.id, { text: d.text, via: 'dashboard' }), 'rejected');
  await assert.rejects(s.ob.revise(d.id, 'x'));
  assert.throws(() => s.ob.replace(d.id, 'x'));
  assert.deepEqual(s.sent, []);
});

test('replace puts the user text in, still needs approve', async () => {
  const s = setup();
  const d = mk(s.ob);
  const r = s.ob.replace(d.id, 'My own words');
  assert.equal(r.status, 'draft');
  assert.equal(r.history.at(-1).kind, 'replace');
  assert.deepEqual(s.sent, []);
  assert.match(await s.ob.approve(d.id, { text: 'Hi Ann, v1', via: 'dashboard' }), /^changed/);
  assert.equal(await s.ob.approve(d.id, { text: 'My own words', via: 'dashboard' }), 'sent');
  assert.deepEqual(s.sent, [['email', 'My own words']]);
});

test('create needs who (name, role) and why, and a valid channel target', () => {
  const s = setup();
  assert.throws(() => mk(s.ob, { to: { ...TO, name: '' } }), /who/);
  assert.throws(() => mk(s.ob, { to: { ...TO, role: ' ' } }), /who/);
  assert.throws(() => mk(s.ob, { why: '' }), /why/);
  assert.throws(() => mk(s.ob, { text: '' }), /text/);
  assert.throws(() => mk(s.ob, { to: { ...TO, email: 'nope' } }), /email/);
  assert.throws(() => mk(s.ob, { channel: 'application' }), /channel/);
  assert.equal(s.store.list('outbox').length, 0);
});

test('linkedin channel needs a linkedin.com/in/ URL; sends via the linkedin sender', async () => {
  const s = setup();
  for (const bad of ['https://linkedin.com/jobs/view/1', 'http://linkedin.com/in/ann', 'https://evil.com/in/ann', 'https://linkedin.com/in/ann?x=1', 'https://linkedin.com.evil.com/in/ann']) {
    assert.throws(() => mk(s.ob, { channel: 'linkedin', to: { ...TO, linkedin: bad } }), /linkedin/, bad);
  }
  const d = mk(s.ob, { channel: 'linkedin', to: { name: 'Ann', role: 'TA', linkedin: 'https://www.linkedin.com/in/ann-lee/' } });
  assert.equal(await s.ob.approve(d.id, { text: d.text, via: 'dashboard' }), 'copied');
  assert.deepEqual(s.sent, [['linkedin', 'Hi Ann, v1']]);
});

test('a sender that throws gives failed, no retry; a bad result is failed too', async () => {
  let calls = 0;
  const s = setup({ email: async () => { calls++; throw new Error('Graph 500'); } });
  const d = mk(s.ob);
  assert.equal(await s.ob.approve(d.id, { text: d.text, via: 'dashboard' }), 'failed');
  assert.equal(calls, 1);
  assert.equal(s.store.get('outbox', d.id).status, 'failed');
  assert.equal(await s.ob.approve(d.id, { text: d.text, via: 'dashboard' }), 'already failed');
  assert.equal(calls, 1);
  // A failed draft can be edited back to draft, and then needs approval again.
  assert.equal(s.ob.replace(d.id, 'again').status, 'draft');

  const t = setup({ email: async () => 'weird' });
  const e = mk(t.ob);
  assert.equal(await t.ob.approve(e.id, { text: e.text, via: 'dashboard' }), 'failed');
});

test('module exports only createOutbox and the pure code helper', () => {
  assert.deepEqual(Object.keys(mod).sort(), ['code', 'createOutbox']);
});
