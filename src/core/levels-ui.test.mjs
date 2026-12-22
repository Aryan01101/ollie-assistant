import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES, levelCard } from '../ui/dashboard/pages.mjs';
import { TITLES, sectionOf } from '../ui/dashboard/hub-model.mjs';
import { MOTIVATION, CLAIM_KINDS, levelSummary } from './levels.mjs';

const bad = '<script>x</script>';
const L = (extra = {}, off = []) => ({ ...levelSummary({ goals: [{ id: 'g', title: bad, status: 'active' }], backlog: [{ goalId: 'g', minutes: 30, status: 'done' }] }, { now: Date.now() }),
  claims: [{ kind: 'cve', title: bad, tier: 'major', proof: { type: 'url', value: bad }, verified: 'evidence', at: 1 }], kinds: CLAIM_KINDS,
  motivation: MOTIVATION.map((m) => ({ ...m, on: !off.includes(m.key) })), log: [{ week: '2027-01-04', tasks: 3, nudges: 2, acted: 1 }], ...extra });

test('Home Level card: Level, XP to next, five stats, Rank, the week; hidden pieces follow the switches', () => {
  const html = levelCard({ levels: L() });
  assert.match(html, /Level 1/);
  assert.match(html, /XP to Level 2/);
  for (const s of ['Knowledge', 'Craft', 'Reach', 'Wealth', 'Vitality']) assert.match(html, new RegExp(s));
  assert.match(html, /Rank D/);
  assert.match(html, /<b>14\/14<\/b>/); // Vitality is out of 14, with what lowers it in the tooltip
  assert.match(html, /title="One point for each of the last 14 days/);
  assert.match(html, /class="sectitle">.*href="#levels" class="link"/s); // the card links through to the Level page
  assert.match(html, /active days? this week/);
  assert.doesNotMatch(levelCard({ levels: L({}, ['rank']) }), /Rank D/);
  assert.doesNotMatch(levelCard({ levels: L({}, ['xp']) }), /XP to Level/);
  assert.equal(levelCard({ levels: L({}, ['xp', 'rank', 'streak']) }), '');
  assert.equal(levelCard({}), '');
});

test('Coach > Level: claim form, bosses, trophies, escaped; Coach > Motivation: a switch per technique and the log', () => {
  assert.equal(sectionOf('levels').id, 'levels'); assert.equal(sectionOf('motivation').id, 'levels');
  assert.ok(TITLES.levels && TITLES.motivation);
  const page = PAGES.levels({ levels: L() }, {});
  assert.match(page, /form data-form="claim"/);
  assert.match(page, /option value="cve"/);
  assert.match(page, /Boss quests/);
  assert.match(page, /data-act="claimFor"/); // a boss at 0 HP: the final blow needs proof
  assert.doesNotMatch(page, /<script/);
  assert.doesNotMatch(PAGES.levels({ levels: L({}, ['bosses']) }, {}), /Boss quests/);
  const mot = PAGES.motivation({ levels: L({}, ['nudges']) });
  assert.equal((mot.match(/role="switch"/g) || []).length, MOTIVATION.length);
  assert.match(mot, /aria-checked="false" aria-label="Nudges[^"]*" data-motivation="nudges"/);
  assert.match(mot, /3 tasks done · 2 nudges, 1 acted on/);
  assert.match(PAGES.levels({}, {}), /not connected/);
});

test('Trophies: an automatically checked claim shows a check mark; evidence shows Proof, a note shows Note', () => {
  const claims = [['auto', 'cve'], ['evidence', 'pr'], ['self', 'course']].map(([verified, kind], i) => ({ kind, title: `T${i}`, tier: 'major', proof: { type: 'id', value: 'X-1234' }, verified, at: i }));
  const page = PAGES.levels({ levels: L({ claims }) }, {});
  assert.equal((page.match(/✓ Checked/g) || []).length, 1);
  assert.match(page, />Proof</);
  assert.match(page, />Note</);
});

test('Level card: rest tokens and caught-up days in positive words only', () => {
  const html = levelCard({ levels: L({ week: { activeDays: 4, streak: 3, tokens: 1, repaired: 1, rested: true } }) });
  assert.match(html, /4 active days this week \(1 caught up\) · streak: 3 weeks · 1 rest token saved\. A rest token carried the streak through last week\./);
  assert.doesNotMatch(html, /broke|missed|lost|fail/i);
  assert.doesNotMatch(levelCard({ levels: L({ week: { activeDays: 1, streak: 0, tokens: 0, repaired: 0 } }) }), /rest token|caught up/);
});
