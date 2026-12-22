// Outlook calendar through Microsoft Graph, read-only: its own device-code sign-in and token, Calendars.Read only.
// The device-code flow is copied from mail.mjs (protected core, so not changed; only its tenant rule and messages are shared). Only busy times leave this file:
// event titles are never read, so nothing an invite says can reach a prompt or the UI.
const GRAPH = 'https://graph.microsoft.com/v1.0';
import { TENANT, NO_APP } from './mail.mjs';

export const CAL_SCOPE = 'Calendars.Read offline_access User.Read';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Graph calendarView JSON (asked for in UTC) -> [{start, end, allDay}] ms; cancelled and "free" entries dropped.
export function parseEvents(json) {
  const t = (x) => { const s = String(x?.dateTime ?? ''); return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`); };
  return (Array.isArray(json?.value) ? json.value : []).filter((e) => e && !e.isCancelled && e.showAs !== 'free')
    .map((e) => ({ start: t(e.start), end: t(e.end), allDay: !!e.isAllDay })).filter((e) => Number.isFinite(e.start) && e.end > e.start);
}

// loadToken() -> {refreshToken} | null, saveToken(obj | null): the caller encrypts (safeStorage); null means delete.
export function createCalendar({ clientId = '', tenant = 'consumers', loadToken, saveToken, fetch = globalThis.fetch, now = Date.now, sleep = wait }) {
  let access = null; // { token, expiresAt }, memory only

  const AUTH = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;

  async function post(path, params) {
    // Checked per call, not at create time, so a bad config.json value cannot stop the app from starting.
    if (!TENANT.test(String(tenant))) throw new Error('microsoft.tenant in config.json must be consumers, organizations, common or a tenant id');
    const res = await fetch(`${AUTH}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, ...params }).toString(),
    });
    return { ok: res.ok, body: await res.json().catch(() => ({})) };
  }

  async function keep(body) {
    access = { token: body.access_token, expiresAt: now() + (Number(body.expires_in) || 3600) * 1000 };
    if (body.refresh_token) await saveToken({ refreshToken: body.refresh_token }); // Microsoft rotates refresh tokens
  }

  async function startLogin() {
    if (!clientId) throw new Error(NO_APP);
    const r = await post('devicecode', { scope: CAL_SCOPE });
    if (!r.ok || !r.body.device_code) throw new Error(`Calendar sign-in failed: ${r.body.error_description ?? r.body.error ?? 'no device code'}`);
    const { device_code, user_code, verification_uri, expires_in = 900 } = r.body;
    const done = (async () => {
      let interval = Number(r.body.interval) || 5;
      const deadline = now() + expires_in * 1000;
      while (now() < deadline) {
        await sleep(interval * 1000);
        const t = await post('token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code });
        if (t.ok && t.body.access_token) return keep(t.body);
        if (t.body.error === 'authorization_pending') continue;
        if (t.body.error === 'slow_down') { interval += 5; continue; }
        throw new Error(t.body.error === 'expired_token' ? 'Sign-in code expired. Try again.' : `Calendar sign-in failed: ${t.body.error ?? 'unknown error'}`);
      }
      throw new Error('Sign-in code expired. Try again.');
    })();
    done.catch(() => {}); // a closed sign-in window must not crash Ollie
    return { userCode: user_code, verificationUri: verification_uri, done };
  }

  async function token() {
    if (access && now() < access.expiresAt - 60_000) return access.token;
    const refreshToken = (await loadToken())?.refreshToken;
    if (!refreshToken) throw new Error('Calendar is not connected');
    const r = await post('token', { grant_type: 'refresh_token', refresh_token: refreshToken, scope: CAL_SCOPE });
    if (!r.ok || !r.body.access_token) {
      if (r.body.error === 'invalid_grant') await logout(); // revoked for good: the UI shows Connect again
      throw new Error(`Calendar token refresh failed: ${r.body.error ?? 'unknown error'}`);
    }
    await keep(r.body);
    return access.token;
  }

  // Busy times between two instants. shortcut: first 200 entries only (no @odata.nextLink paging), plenty for a week.
  async function events(fromMs, toMs) {
    const q = `startDateTime=${new Date(fromMs).toISOString()}&endDateTime=${new Date(toMs).toISOString()}&$select=start,end,isAllDay,showAs,isCancelled&$top=200`;
    const res = await fetch(`${GRAPH}/me/calendarView?${q}`, { headers: { authorization: `Bearer ${await token()}`, prefer: 'outlook.timezone="UTC"' } });
    if (!res.ok) throw new Error(`Graph ${res.status}`);
    return parseEvents(await res.json());
  }

  const isSignedIn = async () => !!(await loadToken())?.refreshToken;
  async function logout() { access = null; await saveToken(null); }

  return { startLogin, isSignedIn, events, logout };
}
