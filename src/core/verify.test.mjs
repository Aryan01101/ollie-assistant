import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createClaims } from './claims.mjs';
import { rankOf } from './levels.mjs';
import { target, apiUrl, judge, verifyClaim } from './verify.mjs';

const claim = (kind, value) => ({ kind, proof: { type: 'id', value }, verified: 'evidence' });
// A fake fetch: url -> [status, json]; records every call. No real network in tests.
const fake = (routes) => {
  const calls = [];
  const f = async (url) => { calls.push(url); const [status, body] = routes[url] ?? [404, {}]; if (status === 0) throw new Error('getaddrinfo ENOTFOUND'); return { status, ok: status >= 200 && status < 300, json: async () => body }; };
  f.calls = calls;
  return f;
};
const owner = { github: 'sam-example', name: 'Sam Example' };

test('targets: each verifier parses only its own kind of proof', () => {
  assert.deepEqual(target(claim('cve', 'cve-2027-12345')), { type: 'cve', id: 'CVE-2027-12345' });
  assert.deepEqual(target(claim('release', 'https://github.com/me/demo-app/releases/tag/v1.0.0')), { type: 'release', owner: 'me', repo: 'demo-app', tag: 'v1.0.0' });
  assert.deepEqual(target(claim('pr', 'https://github.com/acme/widgets/pull/1234')), { type: 'pr', owner: 'acme', repo: 'widgets', n: 1234 });
  assert.deepEqual(target(claim('paper', 'https://doi.org/10.1145/3548606.3560001')), { type: 'paper', doi: '10.1145/3548606.3560001' });
  assert.deepEqual(target(claim('paper', '10.48550/arXiv.2401.00001')), { type: 'paper', doi: '10.48550/arXiv.2401.00001' });
  assert.equal(target(claim('talk', 'https://github.com/acme/widgets/pull/1234')), null); // kind and proof must agree
  assert.equal(target(claim('pr', 'https://github.com/me/x/releases/tag/v1')), null);
  assert.equal(target(claim('cve', 'CVE-27-1')), null);
  assert.equal(target(claim('release', 'https://evil.example/github.com/me/x/releases/tag/v1')), null);
  assert.equal(apiUrl(target(claim('release', 'https://github.com/me/df/releases/tag/v1.0.0'))), 'https://api.github.com/repos/me/df/releases/tags/v1.0.0');
  assert.equal(apiUrl({ type: 'cve', id: 'CVE-2027-1234' }), 'https://cveawg.mitre.org/api/cve/CVE-2027-1234');
  assert.equal(apiUrl({ type: 'paper', doi: '10.1145/a b' }), 'https://doi.org/api/handles/10.1145/a%20b');
});

test('judges: CVE credits name the owner, release exists, PR merged and authored by the owner, DOI resolves', () => {
  const cve = (credits, state = 'PUBLISHED') => ({ cveMetadata: { state }, containers: { cna: { credits } } });
  assert.equal(judge({ type: 'cve' }, cve([{ lang: 'en', value: 'Sam Example of Acme' }]), owner), true);
  assert.equal(judge({ type: 'cve' }, cve([{ lang: 'en', value: 'github user SAM-EXAMPLE' }]), { github: 'sam-example' }), true);
  assert.equal(judge({ type: 'cve' }, cve([{ lang: 'en', value: 'Someone Else' }]), owner), false);
  assert.equal(judge({ type: 'cve' }, cve([{ value: 'Sam Example' }], 'REJECTED'), owner), false);
  assert.equal(judge({ type: 'cve' }, cve([{ value: 'ab' }]), { name: 'ab' }), false); // a name too short to mean anything
  assert.equal(judge({ type: 'cve' }, cve([{ value: 'Sam Example' }]), {}), false); // no owner set: never auto
  assert.equal(judge({ type: 'release', tag: 'v1.0.0' }, { tag_name: 'v1.0.0', draft: false }), true);
  assert.equal(judge({ type: 'release', tag: 'v1.0.0' }, { tag_name: 'v1.0.0', draft: true }), false);
  assert.equal(judge({ type: 'pr' }, { merged_at: '2027-02-01T00:00:00Z', user: { login: 'Sam-Example' } }, owner), true);
  assert.equal(judge({ type: 'pr' }, { merged_at: null, user: { login: 'sam-example' } }, owner), false);
  assert.equal(judge({ type: 'pr' }, { merged_at: '2027-02-01T00:00:00Z', user: { login: 'other' } }, owner), false);
  assert.equal(judge({ type: 'paper' }, { responseCode: 1 }), true);
  assert.equal(judge({ type: 'paper' }, { responseCode: 100 }), false);
});

test('verifyClaim: 404 is "not verified", other errors throw, no verifier is null', async () => {
  const pr = claim('pr', 'https://github.com/acme/widgets/pull/7');
  const f = fake({ 'https://api.github.com/repos/acme/widgets/pulls/7': [200, { merged_at: 'x', user: { login: 'sam-example' } }] });
  assert.equal(await verifyClaim(pr, { fetch: f, owner }), true);
  assert.equal(await verifyClaim(claim('pr', 'https://github.com/acme/widgets/pull/8'), { fetch: f, owner }), false);
  await assert.rejects(verifyClaim(pr, { fetch: fake({ 'https://api.github.com/repos/acme/widgets/pulls/7': [403, {}] }), owner }), /HTTP 403/);
  assert.equal(await verifyClaim(claim('talk', 'https://x.example/t'), { fetch: f, owner }), null);
  assert.equal(f.calls.length, 2); // no call for a kind without a verifier
});

test('claims stream: checked on add, retried once a day while evidence; a network failure leaves it; auto keeps Rank rules', async () => {
  const store = createStore(mkdtempSync(join(tmpdir(), 'verify-')));
  const clock = { t: new Date(2027, 1, 1, 10).getTime() }, logs = [];
  let routes = { 'https://cveawg.mitre.org/api/cve/CVE-2027-1234': [0, {}] }; // offline
  const f = (u, o) => fake(routes)(u, o);
  const L = createClaims({ store, now: () => clock.t, log: (x) => logs.push(x), verify: (c) => verifyClaim(c, { fetch: f, owner }) });
  L.command.run('claim', 'cve CVE-2027-1234 SSRF');
  L.command.run('claim', 'course got an A'); // self: never checked
  await new Promise((r) => setTimeout(r, 10));
  const cve = () => store.list('claims').find((c) => c.kind === 'cve');
  assert.equal(cve().verified, 'evidence');
  assert.equal(cve().checkedAt, undefined);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^claim check failed \(cve\): getaddrinfo/);
  routes = { 'https://cveawg.mitre.org/api/cve/CVE-2027-1234': [200, { cveMetadata: { state: 'PUBLISHED' }, containers: { cna: { credits: [{ value: 'Someone Else' }] } } }] };
  await L.recheck();
  assert.equal(cve().verified, 'evidence'); // no match: stays evidence, checked today
  assert.equal(cve().checkedAt, clock.t);
  routes['https://cveawg.mitre.org/api/cve/CVE-2027-1234'][1].containers.cna.credits.push({ value: 'Sam Example' });
  await L.recheck();
  assert.equal(cve().verified, 'evidence'); // already checked today
  clock.t += 24 * 3600000;
  await L.recheck();
  assert.equal(cve().verified, 'auto');
  assert.equal(store.list('claims').find((c) => c.kind === 'course').verified, 'self');
  assert.equal(rankOf(store.list('claims')).claims, 1); // auto counts like evidence, self not at all
  assert.equal(L.handlers.getLevels().claims.find((c) => c.kind === 'cve').verified, 'auto');
});
