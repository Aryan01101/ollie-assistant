// Daily tasks toward yearly goals: a list of 3-6 tasks per day, not a timetable. Pure and deterministic: no store, no clock,
// no LLM. Local time throughout (Date getters), so "today" and "weekend" are the machine's.
import { outLine } from './triage.mjs';

const MIN = 60000, H = 60 * MIN, DAY = 24 * H;
const BASE = { free: 360, normal: 180, busy: 60 }; // minutes before the 50%-of-free-time cap
const MAX_TASKS = 6, MAX_MIN = 90, BUSY_MAX_MIN = 30, LIGHT = 0.6;
const pad = (n) => String(n).padStart(2, '0');

export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);
const nextDay = (t) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() + 1); return d.getTime(); };
const inQuiet = (h, [a, b]) => (a === b ? false : a < b ? h >= a && h < b : h >= a || h < b);
const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

// Waking hours of the day as [from, to] ms, one per hour outside quiet hours (setHours keeps DST days right).
function wakeSlots(date, quiet) {
  const out = [];
  for (let h = 0; h < 24; h++) if (!inQuiet(h, quiet)) out.push([new Date(date).setHours(h, 0, 0, 0), h === 23 ? nextDay(date) : new Date(date).setHours(h + 1, 0, 0, 0)]);
  return out;
}
function merge(events = []) {
  const xs = events.filter((e) => !e.allDay && e.end > e.start).map((e) => [e.start, e.end]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const x of xs) { const l = out.at(-1); if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([...x]); }
  return out;
}
const busyIn = (slots, ev, from = -Infinity) => slots.reduce((n, [a, b]) => n + ev.reduce((m, [c, d]) => m + overlap(Math.max(a, from), b, c, d), 0), 0);

// events: null = no calendar connected (weekday/weekend only), [] = connected and nothing on.
export function eventMinutes({ date, events, quietHours = [23, 7] }) {
  return events ? Math.round(busyIn(wakeSlots(date, quietHours), merge(events)) / MIN) : 0;
}

export function dayKind({ date, events = null, dayType = null, quietHours = [23, 7] }) {
  if (BASE[dayType]) return dayType; // the user's "I'm busy today" / "I have free time"
  if (eventMinutes({ date, events, quietHours }) >= 360) return 'busy';
  const wd = new Date(date).getDay();
  if (wd === 0 || wd === 6) return 'free';
  return events && eventMinutes({ date, events, quietHours }) === 0 ? 'free' : 'normal';
}

// Minutes of tasks to plan: the day's base, capped at half the free waking time left (from `now` when it is that day).
export function capacity({ date, events = null, quietHours = [23, 7], dayType = null, now = null }) {
  const slots = wakeSlots(date, quietHours), ev = merge(events || []);
  const from = now != null && now > dayStart(date) ? now : dayStart(date);
  const free = slots.reduce((n, [a, b]) => n + overlap(a, b, from, Infinity), 0) - busyIn(slots, ev, from);
  const m = Math.min(BASE[dayKind({ date, events, dayType, quietHours })], (free / MIN) * 0.5);
  return Math.max(0, Math.floor(m / 15) * 15);
}

// A goal with no date is a goal for this year; in its last month it rolls to next year's end.
export function goalDue(g, now) {
  const d = g.due ? new Date(`${g.due}T23:59:59`).getTime() : NaN;
  if (Number.isFinite(d)) return d;
  const y = new Date(now).getFullYear(), end = new Date(y, 11, 31, 23, 59, 59).getTime();
  return end - now < 30 * DAY ? new Date(y + 1, 11, 31, 23, 59, 59).getTime() : end;
}
// How far behind schedule, 0-1: time elapsed toward the due date minus progress. No start date on record: a year before due.
export function behind(g, now) {
  const due = goalDue(g, now), start = Number.isFinite(g.createdAt) ? g.createdAt : due - 365 * DAY;
  const expected = Math.min(1, Math.max(0, (now - start) / Math.max(DAY, due - start)));
  return Math.max(0, expected - (Number(g.progress) || 0) / 100);
}

// The day's list. history: earlier day records [{date, tasks}] (carry-over); settings: {quietHours, dayType, exclude: [keys]}.
// settings.must: {id, text}, the owner's "next week must include" from the Sunday review (pc next), planned on a free or normal day.
export function planDay({ date, now = date, goals = [], backlog = [], commitments = [], events = null, history = [], settings = {} }) {
  const quietHours = settings.quietHours || [23, 7], dayType = settings.dayType || null;
  const full = capacity({ date, events, quietHours, dayType, now });
  // light: Vitality is low (late nights or long days), so plan less instead of praising the overwork.
  const cap = settings.light ? Math.floor((full * LIGHT) / 15) * 15 : full;
  if (!cap) return [];
  const key = dayKey(date), end = nextDay(date), kind = dayKind({ date, events, dayType, quietHours });
  const maxMin = kind === 'busy' ? BUSY_MAX_MIN : MAX_MIN;
  const exclude = new Set(settings.exclude || []);
  const openC = new Map(commitments.filter((c) => c.status === 'open').map((c) => [c.id, c]));
  const openB = new Map(backlog.filter((b) => b.status === 'open').map((b) => [b.id, b]));
  const cands = [];
  const add = (c) => cands.push({ ...c, minutes: Math.min(maxMin, Math.max(15, Math.round(c.minutes / 5) * 5)) });

  // 1. Carry-over: undone tasks from the latest earlier day, once. A task that was already carried goes back to its backlog.
  // One the user moved to tomorrow outranks one merely left open (a goal keeps only two).
  const prev = history.filter((d) => d.date < key).sort((a, b) => (a.date < b.date ? -1 : 1)).at(-1);
  for (const t of prev?.tasks || []) {
    if (!['open', 'moved'].includes(t.status) || t.carried) continue;
    if ((t.backlogId && !openB.has(t.backlogId)) || (t.commitmentId && !openC.has(t.commitmentId))) continue; // finished elsewhere
    add({ ...pick(t), carried: true, priority: t.priority + (t.status === 'moved' ? 6 : 5), why: `From yesterday · ${t.why}` });
  }

  // 2. Open promises due today or overdue (not daily tasks the user asked to be held to).
  for (const c of openC.values()) {
    if (String(c.ref || '').startsWith('day:') || c.due >= end) continue;
    add({ key: `c:${c.id}`, title: c.text, minutes: 30, commitmentId: c.id, goalId: c.goalId || undefined, why: c.due < now ? 'Promise overdue' : 'Promise due today · best before evening', priority: 90 });
  }

  // 3. Yearly goals, the furthest behind first; a goal's second step ranks below every goal's first.
  for (const g of goals.filter((x) => x.status === 'active')) {
    const b = behind(g, now), steps = [...openB.values()].filter((s) => s.goalId === g.id && !exclude.has(`b:${s.id}`)).sort((x, y) => x.order - y.order);
    const list = steps.length ? steps : [{ id: null, title: `Pick the next step for ${g.title}`, minutes: 30 }];
    list.slice(0, 2).forEach((s, i) => add({ key: s.id ? `b:${s.id}` : `g:${g.id}`, title: s.title, minutes: s.minutes, goalId: g.id, backlogId: s.id || undefined,
      why: `For ${g.title}${b >= 0.1 ? ' · behind schedule' : ''}`, priority: 50 + Math.round(b * 40) - i * 15 }));
  }

  // 4. The Sunday review's pick for this week (pc next), above goal steps.
  if (settings.must?.text && kind !== 'busy') add({ key: `n:${settings.must.id}`, title: settings.must.text, minutes: 45, why: 'Your pick for this week', priority: 88 });

  // Highest priority first; same priority: by key, so the same input always gives the same list.
  cands.sort((a, b) => b.priority - a.priority || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const out = [], seen = new Set(), per = new Map();
  let total = 0;
  for (const c of cands) {
    if (out.length >= MAX_TASKS) break;
    if (seen.has(c.key) || exclude.has(c.key)) continue;
    const owner = c.goalId;
    if (owner && (per.get(owner) || 0) >= 2) continue;
    if (total + c.minutes > cap) continue;
    seen.add(c.key); per.set(owner, (per.get(owner) || 0) + 1); total += c.minutes;
    out.push({ ...c, id: `${key}:${c.key}`, status: 'open' });
  }
  return out;
}
const pick = (t) => Object.fromEntries(['key', 'title', 'minutes', 'goalId', 'commitmentId', 'backlogId'].filter((k) => t[k] !== undefined).map((k) => [k, t[k]]));

// "about 2½ h": halves of an hour, minutes under one.
export const aboutTime = (m) => (m < 60 ? `${Math.max(0, Math.round(m))} min` : `${String(Math.floor(Math.round(m / 30) / 2))}${Math.round(m / 30) % 2 ? '½' : ''} h`);
// Numbered by place in the day's list, which never changes, so "pc did 2" still means the same task after "pc did 1".
export const taskLines = (tasks) => tasks.map((t, i) => (t.status && t.status !== 'open' ? null : `${i + 1}. ${t.title} (${aboutTime(t.minutes)})`)).filter(Boolean).join('\n');
export const LIGHT_LINE = 'A lighter list today: you’ve had a few late nights or long days, and rest is part of the plan.';
export const PLAN_ASK = 'When will you start task 1? Reply pc when 10:00 or pc when after lunch.';
// ask: end with the one if-then question (implementation intentions; the 'plan' switch).
export const morningLine = (tasks, { light = false, ask = false } = {}) => (light ? `${LIGHT_LINE}\n` : '') + (tasks.length
  ? `Today: ${tasks.length} task${tasks.length === 1 ? '' : 's'}, about ${aboutTime(tasks.reduce((n, t) => n + t.minutes, 0))}.\n${taskLines(tasks)}\nReply pc did 1 when done.${ask ? `\n${PLAN_ASK}` : ''}`
  : 'Today: nothing planned. Enjoy the time off.');

// "pc when <time or cue>" -> { at } (today, local) | { cue } | { error }. A bare hour that has passed means the afternoon
// ("pc when 3" at 13:00 is 15:00). Anything that is not a time is a cue, kept as words ("after lunch").
export function parseWhen(text, now) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim().replace(/^at /i, '');
  if (!s) return { error: 'Reply pc when 10:00 or pc when after lunch.' };
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i);
  if (!m) return { cue: s.slice(0, 80) };
  let h = Number(m[1]); const min = Number(m[2] || 0), ap = m[3]?.toLowerCase();
  if (min > 59 || h > 23 || (ap && (h < 1 || h > 12))) return { error: `${s} is not a time. Try 10:00 or 3pm.` };
  if (ap) h = (h % 12) + (ap === 'pm' ? 12 : 0);
  let at = new Date(now).setHours(h, min, 0, 0);
  if (at <= now && !ap && !m[2] && h < 12) at = new Date(now).setHours(h + 12, 0, 0, 0);
  return at > now ? { at } : { error: `${s} has passed today. Pick a later time, or just start now.` };
}
export const hhmm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// ---- goal backlog: the only LLM use. The prompt and the parse are pure; the job runs in main (lean Haiku, no tools). ----
export function backlogPrompt(g, done = [], today = '') {
  return `You plan concrete next steps toward a personal goal. Goal: "${outLine(g.title)}"${g.due ? `, due ${g.due}` : ''}${today ? `. Today is ${today}` : ''}.
${g.notes ? `Notes: ${outLine(g.notes).slice(0, 500)}\n` : ''}Already done:\n${done.map((d) => `- ${outLine(d.title)}`).join('\n') || '- nothing yet'}
List the next 6 steps, in order. Each step is one sitting of 15 to 90 minutes, starts with a verb, and says exactly what to do (no "research more").
Reply with JSON only: {"steps":[{"title":"","minutes":45}]}`;
}

// Model text -> backlog rows. Untrusted: outLine, at most 8 steps, minutes snapped to 15-90; longer work is split into parts.
export function parseBacklog(text, goalId, startOrder = 0) {
  const s = String(text ?? ''), fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  let j = null;
  try { j = JSON.parse(fence ? fence[1] : s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return []; }
  const out = [];
  for (const st of Array.isArray(j?.steps) ? j.steps.slice(0, 8) : []) {
    const title = outLine(st?.title).slice(0, 160), m = Math.round(Number(st?.minutes) || 45);
    if (!title) continue;
    const parts = Math.ceil(Math.max(15, m) / MAX_MIN);
    for (let p = 1; p <= parts; p++) out.push({ goalId, title: parts > 1 ? `${title} (part ${p} of ${parts})` : title,
      minutes: Math.min(MAX_MIN, Math.max(15, Math.round(m / parts / 5) * 5)), order: startOrder + out.length, status: 'open' });
  }
  return out;
}

// Done minutes / (done + open) minutes of the goal's backlog, rounded; null with no backlog (progress stays as the user set it).
export function goalProgress(goalId, backlog) {
  const mine = backlog.filter((b) => b.goalId === goalId && ['open', 'done'].includes(b.status));
  const done = mine.filter((b) => b.status === 'done').reduce((n, b) => n + b.minutes, 0), all = mine.reduce((n, b) => n + b.minutes, 0);
  return all ? Math.round((done / all) * 100) : null;
}
export const needsBacklog = (goalId, backlog) => backlog.filter((b) => b.goalId === goalId && b.status === 'open').length < 5;
