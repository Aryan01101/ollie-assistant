import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMail } from './mail.mjs';

// Mock fetch: answers come from a queue of [urlPart, status, body]; every call is recorded.
function setup(answers, saved = null) {
  const calls = [];
  let token = saved;
  const fetch = async (url, init = {}) => {
    calls.push({ url, ...init, form: init.body && !init.body.startsWith('{') ? Object.fromEntries(new URLSearchParams(init.body)) : undefined });
    const [part, status, body] = answers.shift() ?? [];
    assert.ok(part && url.includes(part), `unexpected ${url}`);
    return { ok: status < 300, status, json: async () => body };
  };
  let t = 0;
  const mail = createMail({ clientId: 'cid', fetch, loadToken: () => token, saveToken: (v) => { token = v; }, now: () => t, sleep: async (ms) => { t += ms; } });
  return { mail, calls, token: () => token, tick: (ms) => { t += ms; } };
}
const AUTH = 'login.microsoftonline.com/consumers/oauth2/v2.0';

test('device code flow: pending, slow_down, then tokens saved', async () => {
  const s = setup([
    [`${AUTH}/devicecode`, 200, { device_code: 'dc', user_code: 'ABC', verification_uri: 'https://microsoft.com/devicelogin', interval: 5, expires_in: 900 }],
    [`${AUTH}/token`, 400, { error: 'authorization_pending' }],
    [`${AUTH}/token`, 400, { error: 'slow_down' }],
    [`${AUTH}/token`, 200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600 }],
  ]);
  assert.equal(await s.mail.isSignedIn(), false);
  const login = await s.mail.startLogin();
  assert.equal(login.userCode, 'ABC');
  assert.equal(login.verificationUri, 'https://microsoft.com/devicelogin');
  await login.done;
  assert.deepEqual(s.calls[0].form, { client_id: 'cid', scope: 'Mail.ReadWrite offline_access User.Read' });
  assert.deepEqual(s.calls[1].form, { client_id: 'cid', grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: 'dc' });
  assert.deepEqual(s.token(), { refreshToken: 'rt' });
  assert.equal(await s.mail.isSignedIn(), true);
});

test('device code flow: expired_token rejects', async () => {
  const s = setup([
    [`${AUTH}/devicecode`, 200, { device_code: 'dc', user_code: 'ABC', verification_uri: 'u', interval: 1 }],
    [`${AUTH}/token`, 400, { error: 'expired_token' }],
  ]);
  await assert.rejects((await s.mail.startLogin()).done, /expired/);
  assert.equal(s.token(), null);
});

test('device code flow: stops polling at expires_in', async () => {
  const s = setup([
    [`${AUTH}/devicecode`, 200, { device_code: 'dc', user_code: 'A', verification_uri: 'u', interval: 5, expires_in: 10 }],
    [`${AUTH}/token`, 400, { error: 'authorization_pending' }],
    [`${AUTH}/token`, 400, { error: 'authorization_pending' }],
  ]);
  await assert.rejects((await s.mail.startLogin()).done, /expired/);
  assert.equal(s.calls.length, 3);
});

test('listNew: refreshes, builds the filter URL, maps messages', async () => {
  const s = setup([
    [`${AUTH}/token`, 200, { access_token: 'at2', refresh_token: 'rt2', expires_in: 3600 }],
    ['graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?', 200, { value: [
      { id: 'm1', subject: 'Hi', from: { emailAddress: { name: 'Ann', address: 'ann@x.com' } }, receivedDateTime: '2026-12-15T10:00:00Z', bodyPreview: 'yo', importance: 'normal', isRead: false },
    ] }],
    ['/me/mailFolders/inbox/messages?', 200, { value: [] }],
  ], { refreshToken: 'rt' });
  const list = await s.mail.listNew('2026-12-15T09:00:00Z');
  assert.deepEqual(s.calls[0].form, { client_id: 'cid', grant_type: 'refresh_token', refresh_token: 'rt', scope: 'Mail.ReadWrite offline_access User.Read' });
  assert.deepEqual(s.token(), { refreshToken: 'rt2' });
  const u = new URL(s.calls[1].url);
  assert.equal(u.searchParams.get('$filter'), 'receivedDateTime ge 2026-12-15T09:00:00.000Z');
  assert.equal(u.searchParams.get('$select'), 'id,subject,from,receivedDateTime,bodyPreview,importance,isRead');
  assert.equal(u.searchParams.get('$orderby'), 'receivedDateTime asc');
  assert.equal(u.searchParams.get('$top'), '25');
  assert.equal(s.calls[1].headers.authorization, 'Bearer at2');
  assert.deepEqual(list, [{ id: 'm1', subject: 'Hi', from: 'ann@x.com', fromName: 'Ann', receivedDateTime: '2026-12-15T10:00:00Z', bodyPreview: 'yo', importance: 'normal', isRead: false }]);
  // Access token is reused until near expiry: no second refresh.
  await s.mail.listNew('2026-12-15T09:00:00Z');
  assert.equal(s.calls.length, 3);
  await assert.rejects(s.mail.listNew('not a date'), RangeError);
});

test('createReplyDraft posts createReply with comment, never send', async () => {
  const s = setup([
    [`${AUTH}/token`, 200, { access_token: 'at', expires_in: 3600 }],
    ['/me/messages/a%2Fb%3D/createReply', 201, { id: 'd1' }],
  ], { refreshToken: 'rt' });
  assert.deepEqual(await s.mail.createReplyDraft('a/b=', 'Thanks!'), { id: 'd1' });
  assert.equal(s.calls[1].method, 'POST');
  assert.deepEqual(JSON.parse(s.calls[1].body), { comment: 'Thanks!' });
  assert.ok(s.calls.every((c) => !/\/send\b/i.test(c.url)));
  assert.deepEqual(s.token(), { refreshToken: 'rt' }); // no rotated token: old one kept
});

test('revoked refresh token signs out; not signed in throws', async () => {
  const s = setup([[`${AUTH}/token`, 400, { error: 'invalid_grant' }]], { refreshToken: 'rt' });
  await assert.rejects(s.mail.listNew('2026-12-15T09:00:00Z'), /refresh failed/);
  assert.equal(s.token(), null);
  await assert.rejects(s.mail.listNew('2026-12-15T09:00:00Z'), /not signed in/);
});

test('graph error throws; logout clears token', async () => {
  const s = setup([[`${AUTH}/token`, 200, { access_token: 'at', expires_in: 3600 }], ['/inbox/messages', 500, {}]], { refreshToken: 'rt' });
  await assert.rejects(s.mail.listNew('2026-12-15T09:00:00Z'), /Graph 500/);
  await s.mail.logout();
  assert.equal(s.token(), null);
  assert.equal(await s.mail.isSignedIn(), false);
});

test('createDraft posts a new message to /me/messages and returns id and webLink; never sends', async () => {
  const s = setup([
    [`${AUTH}/token`, 200, { access_token: 'at', expires_in: 3600 }],
    ['graph.microsoft.com/v1.0/me/messages', 201, { id: 'd1', webLink: 'https://outlook.live.com/owa/?ItemID=d1', subject: 'x' }],
  ], { refreshToken: 'rt' });
  assert.deepEqual(await s.mail.createDraft({ to: 'ann@acme.com', subject: 'Hi', body: 'Hello Ann' }), { id: 'd1', webLink: 'https://outlook.live.com/owa/?ItemID=d1' });
  assert.ok(s.calls[1].url.endsWith('/v1.0/me/messages'));
  assert.equal(s.calls[1].method, 'POST');
  assert.deepEqual(JSON.parse(s.calls[1].body), { subject: 'Hi', body: { contentType: 'Text', content: 'Hello Ann' }, toRecipients: [{ emailAddress: { address: 'ann@acme.com' } }] });
  assert.ok(s.calls.every((c) => !/send/i.test(c.url)));
});

test('sendMail is refused without send:true: throws, no fetch', async () => {
  const s = setup([], { refreshToken: 'rt' });
  await assert.rejects(s.mail.sendMail({ to: 'a@b.com', subject: 's', body: 'b' }), /not allowed/);
  assert.equal(s.calls.length, 0);
});

test('SCOPE is unchanged by default; send:true adds Mail.Send and sendMail posts /me/sendMail', async () => {
  const calls = [];
  const answers = [
    [`${AUTH}/token`, 200, { access_token: 'at', expires_in: 3600, scope: 'Mail.ReadWrite User.Read Mail.Send' }],
    ['/me/sendMail', 202, null],
  ];
  const fetch = async (url, init = {}) => {
    calls.push({ url, ...init });
    const [part, status, body] = answers.shift();
    assert.ok(url.includes(part), url);
    return { ok: status < 300, status, json: async () => { if (body === null) throw new SyntaxError('empty'); return body; } };
  };
  const mail = createMail({ clientId: 'cid', fetch, loadToken: () => ({ refreshToken: 'rt' }), saveToken: () => {}, send: true });
  await mail.sendMail({ to: 'ann@acme.com', subject: 'Hi', body: 'Hello' });
  assert.equal(new URLSearchParams(calls[0].body).get('scope'), 'Mail.ReadWrite offline_access User.Read Mail.Send');
  assert.deepEqual(JSON.parse(calls[1].body), { message: { subject: 'Hi', body: { contentType: 'Text', content: 'Hello' }, toRecipients: [{ emailAddress: { address: 'ann@acme.com' } }] }, saveToSentItems: true });
  // The default instance asks for the v1 scopes only (checked in the device-code test too).
  const s = setup([[`${AUTH}/devicecode`, 200, { device_code: 'dc', user_code: 'A', verification_uri: 'u', interval: 1 }], [`${AUTH}/token`, 400, { error: 'expired_token' }]]);
  await assert.rejects((await s.mail.startLogin()).done);
  assert.equal(s.calls[0].form.scope, 'Mail.ReadWrite offline_access User.Read');
});

test('sendMail refuses when the token was not granted Mail.Send', async () => {
  const answers = [[`${AUTH}/token`, 200, { access_token: 'at', expires_in: 3600, scope: 'Mail.ReadWrite User.Read' }]];
  const urls = [];
  const fetch = async (url) => { urls.push(url); const [, status, body] = answers.shift(); return { ok: status < 300, status, json: async () => body }; };
  const mail = createMail({ clientId: 'cid', fetch, loadToken: () => ({ refreshToken: 'rt' }), saveToken: () => {}, send: true });
  await assert.rejects(mail.sendMail({ to: 'a@b.com', subject: 's', body: 'b' }), /Mail\.Send/);
  assert.ok(urls.every((u) => !/sendMail/.test(u)));
});

test('no client id: startLogin explains how to set your own app; nothing is fetched', async () => {
  let fetched = 0;
  const mail = createMail({ fetch: async () => { fetched++; }, loadToken: () => null, saveToken: () => {} });
  await assert.rejects(mail.startLogin(), /microsoft\.clientId in config\.json/);
  assert.equal(fetched, 0);
});

test('tenant: used in the sign-in URL; a bad one is refused before any request', async () => {
  const urls = [];
  const fetch = async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ({ device_code: 'dc', user_code: 'X', verification_uri: 'u' }) }; };
  await createMail({ clientId: 'cid', tenant: 'organizations', fetch, loadToken: () => null, saveToken: () => {}, sleep: () => new Promise(() => {}) }).startLogin();
  assert.match(urls[0], /login\.microsoftonline\.com\/organizations\/oauth2\/v2\.0\/devicecode$/);
  const bad = createMail({ clientId: 'cid', tenant: 'evil.com/x?', fetch, loadToken: () => null, saveToken: () => {} });
  await assert.rejects(bad.startLogin(), /microsoft\.tenant/);
  assert.equal(urls.length, 1);
});
