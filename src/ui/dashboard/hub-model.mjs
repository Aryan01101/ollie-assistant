// Hub view-model: pure functions from Ollie's live data to what each page shows. No DOM here, so core/hub.test.mjs can run it.
// D = { state, mind, coach, scout, upgrade, fleet, hub, now }; a stream that is off or missing is null.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const pct = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
export const hhmm = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–');
export const when = (ms) => (ms ? new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
export const ago = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`; };
const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);

export const MOODS = ['content', 'proud', 'fired_up', 'curious', 'worried', 'disappointed', 'sleepy'];
export const moodOf = (mind) => (MOODS.includes(mind?.mood) ? mind.mood : 'content');
export const moodClass = (m) => m.replace('_', '-'); // the design's CSS spells it fired-up
export const MAX_AGENTS = 5; // engine.mjs maxParallel
const KIND = { job: 'Opening', venture: 'Venture', product: 'Product', ip: 'IP' };
export const kindName = (k) => KIND[k] || String(k ?? '');

export const tasksBy = (D, ...st) => (D.state?.tasks || []).filter((t) => st.includes(t.status));
export const pendingCards = (D) => (D.state?.cards || []).filter((c) => c.status === 'pending');

// Everything that waits on the user, in one list: the bell, the home "Needs you" and the Approvals page all count this.
export function needsYou(D) {
  const now = D.now ?? Date.now();
  const out = [];
  for (const c of pendingCards(D)) out.push({ kind: 'card', id: c.id, title: c.summary, sub: c.category, at: c.createdAt });
  for (const d of D.scout?.outbox || []) if (d.status === 'draft') out.push({ kind: 'draft', id: d.id, title: `Message to ${d.to?.name || 'a contact'}`, sub: d.channel, at: d.createdAt });
  // Upgrade ideas are optional: they show on Needs you and Upgrades, but nothing waits on them, so they are not counted here.
  for (const u of D.upgrade?.upgrades || []) if (u.status === 'awaiting_install') out.push({ kind: 'install', id: u.id, title: `Install ${u.branch || 'upgrade'}`, sub: `tests ${u.tests?.pass ?? '–'} pass / ${u.tests?.fail ?? '–'} fail`, at: u.at });
  for (const c of D.coach?.commitments || []) if (c.status === 'open' && c.due < now) out.push({ kind: 'overdue', id: c.id, title: c.text, sub: `was due ${when(c.due)}`, at: c.due });
  return out;
}

// What the agent is doing now, mapped onto the design's three acts (props on the pet): match (any work), drafting, testing.
export function activity(D) {
  const working = tasksBy(D, 'working');
  const building = (D.upgrade?.wishes || []).filter((w) => ['building', 'testing'].includes(w.status));
  if (D.state?.paused) return { mode: 'stopped', act: 'match', title: 'Paused', detail: 'No new tasks or screen glances until you resume.' };
  if (working.length) {
    const t = working[0];
    const sib = (D.state?.tasks || []).filter((x) => x.missionId === t.missionId);
    const done = sib.filter((x) => ['done', 'failed', 'stopped'].includes(x.status)).length;
    const act = /write|draft|mail|email/i.test(`${t.kind} ${t.title}`) ? 'drafting' : /test/i.test(`${t.kind} ${t.title}`) ? 'testing' : 'match';
    return { mode: 'run', act, title: t.title, detail: t.progress || t.activity || '', done, total: sib.length, more: working.length - 1, task: t };
  }
  if (building.length) return { mode: 'run', act: 'testing', title: `Upgrade: ${building[0].title}`, detail: building[0].status, done: 0, total: 0, more: building.length - 1 };
  if (D.scout?.running) return { mode: 'run', act: 'match', title: 'Scouting', detail: 'Searching for opportunities and ideas', done: 0, total: 0, more: 0 };
  if (D.coach?.focus?.status === 'active') return { mode: 'run', act: 'match', title: 'Focus block', detail: `${D.coach.focus.reason || ''} · until ${hhmm(D.coach.focus.endAt)}`, done: 0, total: 0, more: 0 };
  return { mode: 'idle', act: 'standby', title: 'Ready to help', detail: 'No active missions' };
}

// The home's left state: the most recent finished work today.
const BACKGROUND = ['mind', 'scout', 'upgrade', 'idea'];
export function completed(D) {
  const start = dayStart(D.now ?? Date.now());
  // Your missions only: Ollie's own background jobs (scout, research, mind) are not work you finished.
  const missions = (D.state?.missions || []).filter((m) => m.status === 'done' && !BACKGROUND.includes(m.source) && (m.endedAt || m.createdAt) >= start);
  const finds = (D.scout?.opportunities || []).filter((o) => (o.foundAt || 0) >= start);
  if (missions.length) return { count: missions.length, label: `${missions.length} mission${missions.length > 1 ? 's' : ''} done today`, href: '#activity', link: 'View activity' };
  if (finds.length) return { count: finds.length, label: `${finds.length} find${finds.length > 1 ? 's' : ''} today`, href: '#scout', link: 'View finds' };
  return { count: 0, label: 'Nothing finished yet today', href: '#activity', link: 'View activity' };
}

export const activeGoals = (D) => (D.mind?.goals || []).filter((g) => g.status !== 'dropped');
export const nextPromise = (D) => (D.coach?.commitments || []).filter((c) => c.status === 'open').sort((a, b) => a.due - b.due)[0] || null;

// Claude cost today split by where the mission came from (chat, bar, whatsapp, mind, scout, upgrade...).
export function costSplit(D) {
  const start = dayStart(D.now ?? Date.now());
  const src = new Map((D.state?.missions || []).map((m) => [m.id, m.source || 'other']));
  const by = {};
  for (const t of D.state?.tasks || []) {
    if (!t.endedAt || t.endedAt < start) continue;
    const k = src.get(t.missionId) || 'other';
    by[k] ??= { source: k, costUsd: 0, tokens: 0, tasks: 0 };
    by[k].costUsd += t.costUsd || 0; by[k].tokens += t.tokens || 0; by[k].tasks += 1;
  }
  return Object.values(by).sort((a, b) => b.costUsd - a.costUsd);
}

// Timeline events from every stream, newest first. Scout finds from one run arrive together: one line per run.
export function timeline({ state = {}, mind, scout, upgrade, coach } = {}, max = 25) {
  const ev = [];
  for (const e of mind?.journal || []) ev.push({ at: e.at, kind: e.kind === 'refused' ? 'warn' : '', text: e.kind === 'skipped' ? `Skipped a think: ${e.text}` : e.text, skip: e.kind === 'skipped' });
  for (const m of state.missions || []) {
    ev.push({ at: m.createdAt, kind: '', text: `Started: ${m.text}` });
    if (m.endedAt) ev.push({ at: m.endedAt, kind: m.status === 'done' ? 'ok' : 'warn', text: `${m.status === 'done' ? 'Finished' : m.status}: ${m.text}` });
  }
  const runs = new Map();
  for (const o of scout?.opportunities || []) {
    const k = Math.floor((o.foundAt || 0) / 60000);
    const r = runs.get(k) ?? { at: o.foundAt, kinds: {} };
    r.kinds[o.kind] = (r.kinds[o.kind] || 0) + 1;
    runs.set(k, r);
  }
  for (const r of runs.values()) ev.push({ at: r.at, kind: 'ok', text: `Scout found ${Object.entries(r.kinds).map(([k, n]) => `${n} ${kindName(k).toLowerCase()}`).join(', ')}` });
  for (const w of upgrade?.wishes || []) ev.push({ at: w.createdAt, kind: '', text: `Wishlist: ${w.title} (${w.status})` });
  for (const u of upgrade?.upgrades || []) ev.push({ at: u.at, kind: u.status === 'failed' ? 'warn' : '', text: `Upgrade ${u.status}: ${u.branch || u.commit || ''}` });
  for (const c of coach?.commitments || []) if (c.doneAt) ev.push({ at: c.doneAt, kind: 'ok', text: `You did: ${c.text}` });
  // Identical skips keep only the newest one, so one busy afternoon doesn't bury everything else.
  const out = [], skips = new Set();
  for (const e of ev.filter((x) => x.at).sort((a, b) => b.at - a.at)) {
    if (e.skip) { if (skips.has(e.text)) continue; skips.add(e.text); }
    out.push(e);
  }
  return out.slice(0, max);
}

// Radar: one dot per find. Angle by kind (four sectors), distance from the centre falls as the score rises.
export function radarDots(opps = [], w = 480, h = 280) {
  const kinds = ['job', 'venture', 'product', 'ip'];
  return opps.slice(0, 24).map((o, i) => {
    const k = Math.max(0, kinds.indexOf(o.kind));
    const a = (-Math.PI / 2) + (k + 0.2 + ((i * 37) % 60) / 100) * (Math.PI / 2);
    const r = (1 - pct(o.score) / 100) * 0.85 + 0.08;
    return { id: o.id, x: Math.round(w / 2 + Math.cos(a) * r * (h / 2 - 10)), y: Math.round(h / 2 + Math.sin(a) * r * (h / 2 - 10)), score: pct(o.score), title: o.title };
  });
}

// System trend: keep the samples the hub has seen (one per poll), at most an hour of them.
export function pushSample(list, sys, at, keep = 720) {
  if (!sys || sys.cpu == null) return list;
  const ramPct = sys.ram ? pct((sys.ram.used / sys.ram.total) * 100) : null;
  const gpuPct = sys.gpu ? pct(sys.gpu.util) : null;
  list.push({ at, cpu: pct(sys.cpu), gpu: gpuPct, ram: ramPct });
  while (list.length > keep || (list.length && at - list[0].at > 3600000)) list.shift();
  return list;
}

export const linePath = (samples, key, w = 540, h = 160) => {
  const pts = samples.filter((s) => s[key] != null);
  if (pts.length < 2) return '';
  const t0 = pts[0].at, span = Math.max(1, pts.at(-1).at - t0);
  return pts.map((s, i) => `${i ? 'L' : 'M'}${Math.round(((s.at - t0) / span) * w)} ${Math.round(h - (s[key] / 100) * (h - 8) - 4)}`).join(' ');
};

// The sidebar: groups of sections. A section's `tabs` show as in-page tabs; `more` are sub-pages without a tab (Tools keeps its grid).
// Every route has exactly one section, so the sidebar always lights something and the header title matches its label.
export const NAV = [
  { group: '', items: [{ id: 'home', label: 'Home', icon: 'home' }, { id: 'approvals', label: 'Needs you', icon: 'bell' }, { id: 'levels', label: 'Level', icon: 'chart', tabs: ['levels', 'motivation'] }] },
  { group: 'Work', items: [
    { id: 'missions', label: 'Missions', icon: 'missions', tabs: ['missions', 'new', 'activity'] },
    { id: 'projects', label: 'Projects', icon: 'folder' },
    { id: 'scout', label: 'Scout', icon: 'scout', tabs: ['scout', 'outreach', 'inbox'] },
    { id: 'coach', label: 'Coach', icon: 'coach', tabs: ['coach', 'plan', 'promise', 'report', 'goal'] },
  ] },
  { group: 'Ollie', items: [
    { id: 'mind', label: 'Mind', icon: 'mind', tabs: ['mind', 'thoughtlog', 'chat'] },
    { id: 'knows', label: 'What Ollie knows', icon: 'lock' },
    { id: 'upgrades', label: 'Upgrades', icon: 'upgrades', tabs: ['upgrades', 'lab', 'recovery'] },
    { id: 'fleet', label: 'Fleet', icon: 'fleet', tabs: ['fleet', 'distribution'] },
  ] },
  { group: 'Tools', items: [{ id: 'tools', label: 'Tools', icon: 'tools', more: ['senses', 'mail', 'whatsapp', 'quick', 'github', 'plugins'] }] },
  { group: 'pinned', items: [{ id: 'system', label: 'System', icon: 'pc' }, { id: 'settings', label: 'Settings', icon: 'settings' }, { id: 'guide', label: 'Guide', icon: 'file' }] },
];
// Page titles: the header title and the tab label are the same words.
export const TITLES = {
  home: 'Home', approvals: 'Needs you', missions: 'Missions', new: 'New mission', activity: 'Activity', projects: 'Projects',
  scout: 'Scout', outreach: 'Outreach', inbox: 'Inbox', coach: 'Coach', plan: 'Plan', promise: 'Promises', report: 'Daily report', goal: 'Goal', levels: 'Level', motivation: 'Motivation',
  mind: 'Mind', thoughtlog: 'Journal', chat: 'Chat', knows: 'What Ollie knows', upgrades: 'Upgrades', lab: 'Lab', recovery: 'Recovery', fleet: 'Fleet', distribution: 'Distribution',
  tools: 'Tools', senses: 'Senses', mail: 'Mail', whatsapp: 'WhatsApp', quick: 'Quick bar', github: 'GitHub', plugins: 'Plugins',
  system: 'System', settings: 'Settings', guide: 'Guide',
};
export const SECTIONS = NAV.flatMap((g) => g.items);
// Route -> the section that owns it (kept as GROUPS for older callers).
export const GROUPS = Object.fromEntries(SECTIONS.map((s) => [s.id, [s.id, ...(s.tabs || []).filter((t) => t !== s.id), ...(s.more || [])]]));
export const groupOf = (route) => Object.keys(GROUPS).find((g) => GROUPS[g].includes(route)) || '';
export const sectionOf = (route) => SECTIONS.find((s) => s.id === groupOf(route)) || null;
