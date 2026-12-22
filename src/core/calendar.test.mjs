import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCalendar, parseEvents, CAL_SCOPE } from './calendar.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/graph-calendarview.json', import.meta.url), 'utf8'));
const json = (body, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body });

test('parseEvents: busy and tentative kept as UTC instants; cancelled and free dropped; all-day flagged; no titles', () => {
  const ev = parseEvents(FIXTURE);
  assert.deepEqual(ev, [
    { start: Date.UTC(2027, 0, 4, 1), end: Date.UTC(2027, 0, 4, 3), allDay: false },
    { start: Date.UTC(2027, 0, 4, 6), end: Date.UTC(2027, 0, 4, 7), allDay: false },
    { start: Date.UTC(2027, 0, 5), end: Date.UTC(2027, 0, 6), allDay: true },
  ]);
  assert.deepEqual(parseEvents({}), []);
  assert.deepEqual(parseEvents({ value: [{ start: { dateTime: 'junk' }, end: { dateTime: 'junk' } }, null] }), []);
  assert.equal(parseEvents({ value: [{ start: { dateTime: '2027-01-04T01:00:00+08:00' }, end: { dateTime: '2027-01-04T02:00:00+08:00' } }] })[0].start, Date.UTC(2027, 0, 3, 17));
});

test('device-code sign-in asks for Calendars.Read only, stores the refresh token, then reads calendarView read-only', async () => {
  let saved = null;
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith('/devicecode')) return json({ device_code: 'dc', user_code: 'ABC123', verification_uri: 'https://microsoft.com/devicelogin', interval: 1, expires_in: 60 });
    if (url.endsWith('/token')) {
      const p = new URLSearchParams(init.body);
      if (p.get('grant_type').endsWith('device_code') && calls.filter((c) => c.url.endsWith('/token')).length === 1) return json({ error: 'authorization_pending' }, false);
      return json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    }
    if (url.includes('/me/calendarView')) return json(FIXTURE);
    throw new Error(`unexpected ${url}`);
  };
  const cal = createCalendar({ clientId: 'cid', fetch, loadToken: () => saved, saveToken: (t) => { saved = t; }, sleep: async () => {} });
  assert.equal(await cal.isSignedIn(), false);
  const l = await cal.startLogin();
  assert.equal(l.userCode, 'ABC123');
  await l.done;
  assert.deepEqual(saved, { refreshToken: 'rt' });
  const scope = new URLSearchParams(calls[0].init.body).get('scope');
  assert.equal(scope, CAL_SCOPE);
  assert.doesNotMatch(scope, /Write|Send|Mail/);
  const ev = await cal.events(Date.UTC(2027, 0, 4), Date.UTC(2027, 0, 11));
  assert.equal(ev.length, 3);
  const get = calls.at(-1);
  assert.match(get.url, /\/me\/calendarView\?startDateTime=2027-01-04T00:00:00\.000Z&endDateTime=2027-01-11T00:00:00\.000Z/);
  assert.doesNotMatch(get.url, /subject|body/);
  assert.equal(get.init.method, undefined); // a GET
  assert.equal(get.init.headers.prefer, 'outlook.timezone="UTC"');
  assert.equal(get.init.headers.authorization, 'Bearer at');
  assert.equal(await cal.isSignedIn(), true);
});

test('a revoked token signs the calendar out; a network error keeps it', async () => {
  let saved = { refreshToken: 'old' }, mode = 'revoked';
  const fetch = async () => (mode === 'revoked' ? json({ error: 'invalid_grant' }, false) : json({ error: 'temporarily_unavailable' }, false));
  const cal = createCalendar({ fetch, loadToken: () => saved, saveToken: (t) => { saved = t; } });
  mode = 'down';
  await assert.rejects(cal.events(0, 1), /refresh failed/);
  assert.deepEqual(saved, { refreshToken: 'old' });
  mode = 'revoked';
  await assert.rejects(cal.events(0, 1), /refresh failed/);
  assert.equal(saved, null);
});

test('no client id: startLogin explains how to set your own app', async () => {
  const cal = createCalendar({ fetch: async () => { throw new Error('fetched'); }, loadToken: () => null, saveToken: () => {} });
  await assert.rejects(cal.startLogin(), /microsoft\.clientId in config\.json/);
});
