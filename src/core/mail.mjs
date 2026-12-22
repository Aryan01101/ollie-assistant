// Outlook mail through Microsoft Graph: device-code sign-in, read inbox, save reply drafts.
// By default the scopes have no Mail.Send, so Ollie cannot send mail even by mistake. send:true (scout.mailSend on) adds it.
const GRAPH = 'https://graph.microsoft.com/v1.0';
const BASE_SCOPE = 'Mail.ReadWrite offline_access User.Read';
const SELECT = 'id,subject,from,receivedDateTime,bodyPreview,importance,isRead';

export const TENANT = /^(?:consumers|organizations|common|[\w.-]{1,100})$/;
export const NO_APP = 'No Microsoft app set. Register your own app and put its client id in microsoft.clientId in config.json (see config.example.json).';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// loadToken() -> {refreshToken} | null, saveToken(obj | null): the caller encrypts (safeStorage); null means delete.
export function createMail({ clientId = '', tenant = 'consumers', loadToken, saveToken, fetch = globalThis.fetch, now = Date.now, sleep = wait, send = false }) {
  const SCOPE = send ? `${BASE_SCOPE} Mail.Send` : BASE_SCOPE;
  let access = null; // { token, expiresAt, scope }, memory only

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
    access = { token: body.access_token, expiresAt: now() + (Number(body.expires_in) || 3600) * 1000, scope: String(body.scope ?? '') };
    // Microsoft rotates refresh tokens: always store the newest one.
    if (body.refresh_token) await saveToken({ refreshToken: body.refresh_token });
  }

  async function startLogin() {
    if (!clientId) throw new Error(NO_APP);
    const r = await post('devicecode', { scope: SCOPE });
    if (!r.ok || !r.body.device_code) throw new Error(`Sign-in failed: ${r.body.error_description ?? r.body.error ?? 'no device code'}`);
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
        throw new Error(t.body.error === 'expired_token' ? 'Sign-in code expired. Try again.' : `Sign-in failed: ${t.body.error ?? 'unknown error'}`);
      }
      throw new Error('Sign-in code expired. Try again.');
    })();
    done.catch(() => {}); // a closed sign-in window must not crash Ollie with an unhandled rejection
    return { userCode: user_code, verificationUri: verification_uri, done };
  }

  async function token() {
    if (access && now() < access.expiresAt - 60_000) return access.token;
    const refreshToken = (await loadToken())?.refreshToken;
    if (!refreshToken) throw new Error('Mail is not signed in');
    const r = await post('token', { grant_type: 'refresh_token', refresh_token: refreshToken, scope: SCOPE });
    if (!r.ok || !r.body.access_token) {
      // Revoked or expired for good: forget it so the UI shows "Sign in" again. Network errors keep it.
      if (r.body.error === 'invalid_grant') await logout();
      throw new Error(`Mail token refresh failed: ${r.body.error ?? 'unknown error'}`);
    }
    await keep(r.body);
    return access.token;
  }

  async function graph(path, init = {}) {
    const res = await fetch(`${GRAPH}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await token()}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });
    if (!res.ok) throw new Error(`Graph ${res.status}`);
    return res.status === 202 || res.status === 204 ? null : res.json();
  }

  async function listNew(sinceIso) {
    // toISOString also rejects junk, so nothing odd reaches the $filter.
    const since = new Date(sinceIso).toISOString();
    // Oldest first, and ge: the caller moves lastSeen to the last mail it handled, so a burst of 25+ is read over
    // several polls and a mail sharing the boundary second is not skipped (the caller drops ids it already has).
    const q = `$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}&$select=${SELECT}&$orderby=${encodeURIComponent('receivedDateTime asc')}&$top=25`;
    const j = await graph(`/me/mailFolders/inbox/messages?${q}`);
    return (j?.value ?? []).map((m) => ({
      id: m.id,
      subject: m.subject ?? '',
      from: m.from?.emailAddress?.address ?? '',
      fromName: m.from?.emailAddress?.name ?? '',
      receivedDateTime: m.receivedDateTime,
      bodyPreview: m.bodyPreview ?? '',
      importance: m.importance,
      isRead: !!m.isRead,
    }));
  }

  // Saves a reply in Drafts. Never sends.
  const createReplyDraft = (messageId, text) =>
    graph(`/me/messages/${encodeURIComponent(messageId)}/createReply`, { method: 'POST', body: JSON.stringify({ comment: text }) });

  const message = ({ to, subject, body }) => ({ subject: String(subject ?? ''), body: { contentType: 'Text', content: String(body ?? '') },
    toRecipients: [{ emailAddress: { address: String(to) } }] });

  // A new message in Drafts (outreach). Never sends: the user clicks Send in Outlook.
  async function createDraft(m) {
    const j = await graph('/me/messages', { method: 'POST', body: JSON.stringify(message(m)) });
    return { id: j?.id, webLink: j?.webLink };
  }

  // Only the outbox gate calls this, after the user approved the exact text.
  async function sendMail(m) {
    if (!send) throw new Error('Sending mail is not allowed (scout.mailSend is off)');
    await token();
    if (!/(?:^|[\s/])Mail\.Send(?:\s|$)/i.test(access?.scope ?? '')) throw new Error('The mail sign-in has no Mail.Send permission: sign in again');
    await graph('/me/sendMail', { method: 'POST', body: JSON.stringify({ message: message(m), saveToSentItems: true }) });
  }

  const isSignedIn = async () => !!(await loadToken())?.refreshToken;

  async function logout() { access = null; await saveToken(null); }

  return { startLogin, isSignedIn, listNew, createReplyDraft, createDraft, sendMail, logout };
}
