// Level, XP, stats and Rank: derived from the stores, like goalProgress. Pure: no store, no clock, no LLM, and nothing here is
// ever stored, so the numbers can be audited and the mind can't set them. Level is for effort, Rank only for claims with proof.
import { config } from './config.mjs';
import { capacity, dayKey, dayStart, goalProgress } from './dayplan.mjs';

const MIN = 60000, DAY = 24 * 60 * MIN;
export const STATS = ['knowledge', 'craft', 'reach', 'wealth', 'vitality'];
export const TIER_XP = { minor: 250, major: 1000, headline: 3000 };
const FOCUS_MAX = 120, SELF_CAP = 1.5, VITALITY_DAYS = 14;

// The claims table: a broad default set, extended or overridden by config levels.claimKinds ({ key: { label, tier, stat } }).
const DEFAULT_KINDS = {
  release: { label: '1.0 release shipped', tier: 'headline', stat: 'craft' },
  stars: { label: 'Users or stars on a project', tier: 'minor', stat: 'reach' },
  pr: { label: 'Open-source contribution merged', tier: 'major', stat: 'craft' },
  cve: { label: 'Security advisory (CVE) credited to you', tier: 'major', stat: 'craft' },
  paper: { label: 'Paper or report published', tier: 'headline', stat: 'knowledge' },
  post: { label: 'Blog post or write-up published', tier: 'minor', stat: 'reach' },
  talk: { label: 'Talk or presentation given', tier: 'major', stat: 'reach' },
  course: { label: 'Course or certification completed', tier: 'major', stat: 'knowledge' },
  book: { label: 'Book finished', tier: 'minor', stat: 'knowledge' },
  job: { label: 'New job or promotion', tier: 'headline', stat: 'wealth' },
  sale: { label: 'First sale', tier: 'headline', stat: 'wealth' },
  savings: { label: 'Savings goal reached', tier: 'major', stat: 'wealth' },
  fitness: { label: 'Fitness milestone reached', tier: 'major', stat: 'vitality' },
  mention: { label: 'Someone else wrote or made a video about your work', tier: 'major', stat: 'reach' },
};
const okKind = (k) => k && typeof k.label === 'string' && TIER_XP[k.tier] && STATS.includes(k.stat);
export const CLAIM_KINDS = Object.fromEntries(Object.entries({ ...DEFAULT_KINDS, ...(config.levels.claimKinds || {}) })
  .filter(([, k]) => okKind(k)).map(([key, k]) => [key.toLowerCase(), k]));
// Rank S: every headline goal (claim kinds, config levels.headlineGoals) claimed with proof. None set: Rank A plus 25 claims.
export const HEADLINE_GOALS = Object.freeze((config.levels.headlineGoals || []).filter((k) => CLAIM_KINDS[k]));
const S_CLAIMS = 25;

// Every technique Ollie uses on the owner, each with a switch (settings.motivation[key] === false turns it off).
export const MOTIVATION = [
  { key: 'dailyList', name: 'Daily task list', what: 'Each morning Ollie makes a short list of tasks toward your goals and promises. After late nights or long days (low Vitality) the list is lighter.' },
  { key: 'morning', name: 'Morning plan message', what: 'The day’s list, numbered, sent when it is made, so you can reply “pc did 1”.' },
  { key: 'plan', name: 'One plan in the morning', what: 'The morning message asks when you’ll start task 1. Reply “pc when 10:00” and a bubble (or a message when you are away) reminds you then, within the nudge limits; a cue like “after lunch” shows on Today.' },
  { key: 'nudges', name: 'Nudges when you sit down or a game closes', what: 'A pet bubble with the next task, at most 3 a day, never in quiet hours, games or focus.' },
  { key: 'xp', name: 'XP and Level', what: 'About 1 XP per minute of finished work. Shown on Home and in the pet’s bubble. Never goes down.' },
  { key: 'rank', name: 'Rank from claims', what: 'D to S, moved only by achievements with proof (a link or an ID). Public IDs (GitHub releases and PRs, DOIs, CVE IDs) are checked against public records once a day and get a ✓.' },
  { key: 'streak', name: 'Streak weeks', what: 'A week with 4 active days counts. Only an unbroken streak is shown. Every 2 streak weeks save a rest token (2 at most) that covers a short week, and a missed day is caught up by an hour’s work within the next 2 days.' },
  { key: 'bosses', name: 'Boss quests', what: 'Each goal as a boss: its HP is the open backlog; the final blow needs proof.' },
  { key: 'closeout', name: 'Evening close-out', what: 'At the evening report hour, one pet bubble with today’s done count, XP, streak and tomorrow’s first task. When you are away it comes as a message instead. Once a day.' },
  { key: 'review', name: 'Sunday review', what: 'Sundays at the evening report hour: the week in numbers, each boss, and one question. Your answer (“pc next …”) goes on next week’s list.' },
  { key: 'reactions', name: 'Slime reactions', what: 'The slime looks proud on a level-up and droops when a promise slips. Never words of blame.' },
];
export const motivationOn = (settings, key) => settings?.motivation?.[key] !== false;

const inQuiet = (t, [a, b] = [23, 7]) => { const h = new Date(t).getHours(); return a === b ? false : a < b ? h >= a && h < b : h >= a || h < b; };

// A goal's stat: its own `stat`, else from its title.
export function goalStat(g) {
  if (STATS.includes(g?.stat)) return g.stat;
  const t = String(g?.title || '');
  if (/stud|exam|grade|course|book|\bread\b|research|report|paper|thesis/i.test(t)) return 'knowledge';
  if (/sell|sale|product|business|landing|payment|revenue|shop|customer|save|saving|job/i.test(t)) return 'wealth';
  if (/post|blog|talk|network|mentor|conference|video|audience/i.test(t)) return 'reach';
  return 'craft';
}

// Every XP event from the stores: { at, xp, stat, self, minutes }. self: the user pressed it (capped per day); otherwise
// logged by the engine or attached to proof (uncapped).
export function xpEvents({ days = [], backlog = [], commitments = [], focus = [], claims = [], goals = [] }) {
  const goal = new Map(goals.map((g) => [g.id, g]));
  const statOf = (x) => (x.goalId && goal.has(x.goalId) ? goalStat(goal.get(x.goalId)) : null);
  const out = [], viaDay = new Set();
  for (const d of days) for (const t of d.tasks || []) {
    if (t.status !== 'done') continue;
    if (t.backlogId) viaDay.add(t.backlogId);
    const at = Number.isFinite(t.at) ? t.at : dayStart(`${d.date}T12:00:00`);
    out.push({ at, xp: t.minutes * (t.carried || t.held ? 1.5 : 1), stat: statOf(t), self: true, minutes: t.minutes });
  }
  for (const b of backlog) if (b.status === 'done' && Number.isFinite(b.doneAt) && !viaDay.has(b.id)) out.push({ at: b.doneAt, xp: b.minutes, stat: statOf(b), self: true, minutes: b.minutes });
  for (const c of commitments) if (c.status === 'done' && Number.isFinite(c.doneAt)) out.push({ at: c.doneAt, xp: c.doneAt <= c.due ? 25 : 10, stat: statOf(c), self: true, minutes: 0 });
  const focusDay = new Map();
  for (const f of focus) {
    if (f.status !== 'ended' || !Number.isFinite(f.startAt)) continue;
    const k = dayKey(f.startAt), m = Math.min(FOCUS_MAX - (focusDay.get(k) || 0), Math.round((f.endAt - f.startAt) / MIN));
    if (m <= 0) continue;
    focusDay.set(k, (focusDay.get(k) || 0) + m);
    out.push({ at: f.startAt, xp: m, stat: null, self: true, minutes: m });
  }
  for (const c of claims) if (Number.isFinite(c.at)) out.push({ at: c.at, xp: TIER_XP[c.tier] || 0, stat: c.stat || null, self: c.verified === 'self', minutes: 0, claim: true });
  return out.sort((a, b) => a.at - b.at);
}

// Self-reported XP per day is capped at 1.5x that day's capacity (no calendar for past days: the day's base and type).
// Returns the events with `xp` scaled down on days over the cap, plus each day's raw self minutes (for Vitality).
export function capped(events, { days = [], quietHours = [23, 7] } = {}) {
  const type = new Map(days.map((d) => [d.date, d.dayType || null]));
  const self = new Map();
  for (const e of events) if (e.self) { const k = dayKey(e.at); self.set(k, (self.get(k) || 0) + e.xp); }
  const factor = new Map(), over = new Set();
  for (const [k, n] of self) {
    const cap = SELF_CAP * capacity({ date: dayStart(`${k}T12:00:00`), quietHours, dayType: type.get(k) });
    factor.set(k, n > cap ? cap / n : 1);
    if (n > cap) over.add(k);
  }
  return { events: events.map((e) => (e.self ? { ...e, xp: e.xp * factor.get(dayKey(e.at)) } : e)), over };
}

export const xpToNext = (level) => 60 + 40 * level; // front-loaded: Lv 5 in ~4 days, Lv 10 ~2 weeks, Lv 20 ~7 weeks at ~180 XP a day
// Level 1 at 0 XP; xpToNext(L) more to reach L + 1.
export function levelOf(xp) {
  let level = 1, rest = Math.max(0, Math.floor(xp));
  while (rest >= xpToNext(level)) { rest -= xpToNext(level); level++; }
  return { level, xp: Math.max(0, Math.floor(xp)), into: rest, need: xpToNext(level) };
}

// Vitality: the last 14 full days, one point per day without quiet-hours work and not over the self-reported cap.
// The only stat that can fall; `low` (3+ late nights or 3+ overworked days) is the anti-burnout flag.
export function vitality(events, over, now, quietHours = [23, 7]) {
  const from = dayStart(now) - VITALITY_DAYS * DAY, to = dayStart(now);
  const nights = new Set(events.filter((e) => e.self && !e.claim && e.at >= from && e.at < to && inQuiet(e.at, quietHours)).map((e) => dayKey(e.at)));
  const busy = [...over].filter((k) => { const t = dayStart(`${k}T12:00:00`); return t >= from && t < to; });
  return { value: VITALITY_DAYS - new Set([...nights, ...busy]).size, nights: nights.size, over: busy.length, low: nights.size >= 3 || busy.length >= 3 };
}

// Vitality straight from the stores (days.mjs asks it before building the day's list).
export function vitalityOf(s, { now, quietHours = [23, 7] } = {}) {
  const raw = xpEvents(s);
  return vitality(raw, capped(raw, { days: s.days, quietHours }).over, now, quietHours);
}

export const statValue =(xp) => Math.floor(Math.sqrt(Math.max(0, xp) / 10));

// Rank from claims with proof only (self claims never move it).
export function rankOf(claims = []) {
  const real = claims.filter((c) => c.verified !== 'self');
  const n = real.length, major = real.filter((c) => c.tier === 'major' || c.tier === 'headline').length;
  const kinds = new Set(real.map((c) => c.kind));
  const a = n >= 15 && major >= 4;
  const s = HEADLINE_GOALS.length ? HEADLINE_GOALS.every((k) => kinds.has(k)) : n >= S_CLAIMS;
  const rank = a && s ? 'S' : a ? 'A' : n >= 8 && major >= 1 ? 'B' : n >= 3 ? 'C' : 'D';
  const more = (x, what) => (x > 0 ? `${x} more ${what}` : '');
  const next = {
    D: () => `${more(3 - n, n === 2 ? 'claim' : 'claims')} with proof for Rank C`,
    C: () => `${[more(8 - n, 8 - n === 1 ? 'claim' : 'claims'), major < 1 ? '1 major one' : ''].filter(Boolean).join(' and ')} for Rank B`,
    B: () => `${[more(15 - n, 15 - n === 1 ? 'claim' : 'claims'), more(4 - major, 4 - major === 1 ? 'major one' : 'major ones')].filter(Boolean).join(' and ')} for Rank A`,
    A: () => (HEADLINE_GOALS.length ? `Claim every headline goal for Rank S: ${HEADLINE_GOALS.filter((k) => !kinds.has(k)).map((k) => CLAIM_KINDS[k].label).join(', ')} left`
      : `${more(S_CLAIMS - n, S_CLAIMS - n === 1 ? 'claim' : 'claims')} for Rank S`),
    S: () => (HEADLINE_GOALS.length ? 'Every headline goal claimed.' : 'Rank S reached.'),
  }[rank]();
  return { rank, claims: n, major, next };
}

const weekStart = (t) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }; // Monday
const shift = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
const REST_MAX = 2, REPAIR_MIN = 60; // a repair day holds its own 30 minutes plus a 30-minute catch-up
// Active days this week and the streak of weeks with 4+ active days (this week joins once it has 4). 0 = nothing to show.
// 48-hour repair: a day without work counts when one of the next two days (up to today) has an hour of it; each such day
// repairs one. Rest tokens: every 2 streak weeks earn one (2 at most); a short week then spends one instead of ending the streak.
export function weeks(events, now) {
  const work = events.filter((e) => !e.claim), active = new Set(work.map((e) => dayKey(e.at))), mins = new Map();
  for (const e of work) mins.set(dayKey(e.at), (mins.get(dayKey(e.at)) || 0) + (e.minutes || 0));
  const today = dayStart(now), thisWeek = weekStart(now), first = work.length ? weekStart(Math.min(...work.map((e) => e.at))) : thisWeek;
  const repaired = new Set(), used = new Set();
  for (let t = first; t < today; t = shift(t, 1)) {
    if (active.has(dayKey(t))) continue;
    const r = [1, 2].map((n) => shift(t, n)).find((x) => x <= today && !used.has(dayKey(x)) && (mins.get(dayKey(x)) || 0) >= REPAIR_MIN);
    if (r) { used.add(dayKey(r)); repaired.add(dayKey(t)); }
  }
  const counts = (d) => active.has(dayKey(d)) || repaired.has(dayKey(d));
  const count = (w) => [0, 1, 2, 3, 4, 5, 6].filter((i) => counts(shift(w, i))).length;
  let streak = 0, tokens = 0, earned = 0, rested = false;
  for (let w = first; w < thisWeek; w = shift(w, 7)) {
    rested = false;
    if (count(w) >= 4) { streak++; if (++earned === 2) { earned = 0; tokens = Math.min(REST_MAX, tokens + 1); } }
    else if (streak && tokens) { tokens--; rested = true; } // the streak holds; the week is not added to it
    else streak = 0;
  }
  const activeDays = count(thisWeek);
  return { activeDays, streak: streak + (activeDays >= 4 ? 1 : 0), tokens, rested: rested && streak > 0,
    repaired: [0, 1, 2, 3, 4, 5, 6].filter((i) => repaired.has(dayKey(shift(thisWeek, i)))).length };
}

// Each active goal as a boss: HP = open backlog minutes, damage = done minutes (goalProgress upside down). Three phases by
// damage. Defeated only when a claim with proof names the goal. The first three (store order) are featured, the rest wait.
export function bosses(goals = [], backlog = [], claims = []) {
  const list = goals.filter((g) => g.status === 'active').map((g) => {
    const mine = backlog.filter((b) => b.goalId === g.id && ['open', 'done'].includes(b.status));
    const max = mine.reduce((n, b) => n + b.minutes, 0), hp = mine.filter((b) => b.status === 'open').reduce((n, b) => n + b.minutes, 0);
    const p = goalProgress(g.id, backlog) ?? 0, proof = claims.some((c) => c.goalId === g.id && c.verified !== 'self');
    return { id: g.id, title: g.title, stat: goalStat(g), hp, max, progress: p, phase: Math.min(3, Math.floor(p / 34) + 1),
      state: proof ? 'defeated' : max && !hp ? 'final' : 'fighting' };
  });
  const live = list.filter((b) => b.state !== 'defeated');
  return { featured: live.slice(0, 3), gate: live.slice(3), defeated: list.filter((b) => b.state === 'defeated') };
}

// The experiment log: per week (newest first), tasks done, nudges sent and acted on. Counts only.
export function experimentLog({ days = [], nudges = [], now, weeksBack = 4 }) {
  const out = [];
  for (let i = 0; i < weeksBack; i++) {
    const s = new Date(weekStart(now)); s.setDate(s.getDate() - 7 * i);
    const e = new Date(s); e.setDate(e.getDate() + 7);
    const inW = (t) => t >= s.getTime() && t < e.getTime();
    const done = days.filter((d) => inW(dayStart(`${d.date}T12:00:00`))).flatMap((d) => d.tasks || []).filter((t) => t.status === 'done');
    const ns = nudges.filter((n) => inW(n.at));
    out.push({ week: dayKey(s), tasks: done.length, nudges: ns.length, acted: ns.filter((n) => n.acted).length });
  }
  return out;
}

// Everything the Level card, Coach > Level and the pet need, from the raw stores.
export function levelSummary(s, { now, quietHours = [23, 7] } = {}) {
  const raw = xpEvents(s), { events, over } = capped(raw, { days: s.days, quietHours });
  const xp = events.reduce((n, e) => n + e.xp, 0), statXp = {};
  for (const e of events) if (e.stat) statXp[e.stat] = (statXp[e.stat] || 0) + e.xp;
  const vit = vitality(raw, over, now, quietHours);
  const stats = Object.fromEntries(STATS.map((k) => [k, k === 'vitality' ? vit.value : statValue(statXp[k] || 0)]));
  return { ...levelOf(xp), stats, vitality: vit, rank: rankOf(s.claims), week: weeks(raw, now), bosses: bosses(s.goals, s.backlog, s.claims) };
}

// "pc claim <kind> <proof> [title]": a URL, file path or ID (has a digit, no spaces) is evidence; anything else is a self note.
const URL_RE = /^https?:\/\/\S+$/i, PATH_RE = /^(?:[a-z]:[\\/]|\\\\|\/)\S*$/i, ID_RE = /^(?=.*\d)[a-z0-9][\w./:#-]{3,}$/i;
export function proofOf(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const [first, ...rest] = s.split(/\s+/);
  const type = URL_RE.test(first) ? 'url' : PATH_RE.test(first) ? 'file' : ID_RE.test(first) ? 'id' : null;
  return type ? { proof: { type, value: first.slice(0, 500) }, note: rest.join(' ') } : { proof: { type: 'note', value: s.slice(0, 500) }, note: '' };
}
// -> a claims row (without id) or { error }. goalId: the boss this claim finishes, if any.
export function makeClaim({ kind, proof, title = '', goalId = null }, now) {
  const k = CLAIM_KINDS[String(kind || '').toLowerCase()];
  if (!k) return { error: `Unknown kind. One of: ${Object.keys(CLAIM_KINDS).join(', ')}.` };
  const p = proofOf(proof);
  if (!p) return { error: 'A claim needs proof: a link, an ID (like a DOI or a PR link) or a file path. A plain note works too, but it does not move Rank.' };
  const name = String(title || p.note || '').replace(/\s+/g, ' ').trim().slice(0, 160) || k.label;
  return { kind: String(kind).toLowerCase(), title: name, stat: k.stat, tier: k.tier, proof: p.proof, verified: p.proof.type === 'note' ? 'self' : 'evidence', status: 'claimed', goalId: goalId || null, at: now };
}
