// Coach: commitments, the escalation ladder, focus blocks with game blocking, the daily report.
// The stop phrase (stop.mjs) and the kill filter (blocker.pickKills) are protected core and always applied here.
import * as blocker from './blocker.mjs';
import { pickKills } from './blocker.mjs';
import { createStop, safeCoachPatch } from './stop.mjs';
import { parseAlarm } from './alarms.mjs';
import { clean } from './triage.mjs';

const MIN = 60000, H = 60 * MIN, DAY = 24 * H;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const SOURCES = ['user', 'scout', 'mind'];
const USAGE = 'Usage: pc promise <text> by <when>. When: today, tonight, tomorrow, friday, in 2 h, at 5pm or 2027-01-31.';

export function parseDue(text, now = Date.now()) {
  const s = String(text ?? '').trim().toLowerCase();
  const at = (days, h, m = 0) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
  if (s === 'today' || s === 'tonight') return at(0, 21);
  if (s === 'tomorrow') return at(1, 17);
  const wd = DAYS.indexOf(s);
  if (wd >= 0) return at((wd - new Date(now).getDay() + 7) % 7 || 7, 17);
  let m = s.match(/^in\s+(\d+(?:\.\d+)?)\s*(m|mins?|minutes?|h|hrs?|hours?|d|days?)$/);
  if (m) return now + Number(m[1]) * { m: MIN, h: H, d: DAY }[m[2][0]];
  if (/^at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?$/.test(s)) return parseAlarm(`alarm ${s}`, new Date(now))?.at.getTime() ?? null;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const d = new Date(+m[1], m[2] - 1, +m[3], 17);
    return d.getMonth() === m[2] - 1 && d.getDate() === +m[3] ? d.getTime() : null;
  }
  return null;
}

// The level to act at now (0 = nothing). Rises one step per call, at least 15 min apart.
export function ladderStep(c, now, { ladderMin = [-120, 0, 30, 120, 240], quiet = false, away = false, standingDown = false } = {}) {
  const cur = c.level || 0;
  if (standingDown || quiet || c.status !== 'open' || cur >= 5) return 0;
  if (c.lastNudgeAt && now - c.lastNudgeAt < 15 * MIN) return 0;
  const mins = (now - c.due) / MIN;
  const due = ladderMin.filter((t) => mins >= t).length;
  const next = away ? Math.max(cur + 1, 4) : cur + 1; // away: bubble, bounce and card can't be seen
  return due >= next ? next : 0;
}

const inQuiet = (t, [a, b] = [23, 7]) => { const h = new Date(t).getHours(); return a === b ? false : a < b ? h >= a && h < b : h >= a || h < b; };
const hhmm = (ms) => new Date(ms).toTimeString().slice(0, 5);
const when = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);
const line = (s) => clean(s).trim().slice(0, 200);
const label = (c) => `#${c.n} ${c.text}`;

export function createCoach({ store, tell = () => {}, waSend = () => {}, notify = () => {}, petSay = () => {}, react = () => {},
  isAway = () => false, procs = blocker, now = Date.now, log = () => {} }) {
  const stop = createStop({ store, now });
  const cfg = () => store.getSettings().coach ?? {};
  const open = () => store.list('commitments', (c) => c.status === 'open');
  const activeFocus = () => store.list('focus', (f) => f.status === 'active').at(-1);
  let mindNag = null, lastMindNudge = -Infinity, sweeping = false, timers = [];

  const calm = () => { mindNag = null; const f = activeFocus(); if (f) store.patch('focus', f.id, { status: 'cancelled' }); };
  const stopCheck = (text) => { const r = stop.check(text); if (r) calm(); return r; };
  const standDown = () => { const r = stop.standDown(); calm(); return r; };

  function add({ text, due, source = 'user', ref = null, goalId = null } = {}) {
    const t = line(text);
    if (!t || !Number.isFinite(due)) throw new Error('A promise needs text and a due time.');
    return store.put('commitments', { n: store.nextNumber(), text: t, due, source: SOURCES.includes(source) ? source : 'user',
      ref, goalId, status: 'open', level: 0, lastNudgeAt: 0, createdAt: now(), doneAt: null });
  }

  function setStatus(id, status) {
    const c = store.get('commitments', id);
    if (!c || !['open', 'done', 'dropped'].includes(status)) return null;
    const r = store.patch('commitments', id, { status, doneAt: status === 'done' ? now() : null, ...(status === 'open' && { level: 0, lastNudgeAt: 0 }) });
    const f = activeFocus();
    if (status !== 'open' && f?.commitmentId === id) store.patch('focus', f.id, { status: 'ended' });
    if (status === 'done') react('proud');
    return r;
  }

  function completeByRef(ref) {
    const c = ref && open().find((x) => x.ref === ref);
    return c ? !!setStatus(c.id, 'done') : false;
  }

  function startFocus(min, reason = 'Focus', commitmentId = null) {
    if (stop.active()) return 'Standing down, so no focus block now.';
    const f = activeFocus();
    if (f) return `A focus block is already on until ${hhmm(f.endAt)}.`;
    const m = Number(min) >= 1 && Number(min) <= 480 ? Math.round(Number(min)) : cfg().focusMin || 60;
    const t = now();
    store.put('focus', { startAt: t, endAt: t + m * MIN, reason: line(reason) || 'Focus', commitmentId, status: 'active', killed: [] });
    react('fired_up');
    return `Focus on for ${m} min, until ${hhmm(t + m * MIN)}. Games get closed.`;
  }

  function endFocus() {
    const f = activeFocus();
    if (!f) return 'No focus block is on.';
    store.patch('focus', f.id, { status: 'ended' });
    return 'Focus block ended.';
  }

  async function sweep() {
    const f = activeFocus();
    if (!f || sweeping) return [];
    if (now() >= f.endAt) { store.patch('focus', f.id, { status: 'ended' }); return []; }
    // The stop phrase is checked in main, not here: the block it left running ends on the next sweep.
    if (stop.active()) { store.patch('focus', f.id, { status: 'cancelled' }); return []; }
    sweeping = true;
    try {
      const list = await procs.listProcesses();
      if (stop.active() || store.get('focus', f.id)?.status !== 'active') return []; // stood down while listing
      const blockList = (Array.isArray(cfg().blockList) ? cfg().blockList : []).filter((x) => typeof x === 'string');
      const killed = [];
      for (const p of pickKills(list, { blockList, selfPids: [process.pid, process.ppid] })) {
        if (await procs.kill(p.pid)) killed.push({ name: p.name, pid: p.pid, at: now() });
        else log(`focus: could not close ${p.name} (${p.pid}), skipped`);
      }
      if (killed.length) store.patch('focus', f.id, { killed: [...store.get('focus', f.id).killed, ...killed].slice(-100) });
      return killed;
    } finally { sweeping = false; }
  }

  function act(level, c) {
    const what = label(c), due = when(c.due);
    if (level === 1) petSay(`${what} is due ${due}.`);
    else if (level === 3) notify(`Overdue: ${what} (due ${due}).`);
    else if (level === 4) waSend(`Still not done: ${what}, due ${due}. Reply "pc done ${c.n}" when it is.`);
    else if (level === 5) startFocus(cfg().focusMin, `Finish ${what}`, c.id);
    // level 2 is the bouncing pet: nag() reads it from the commitment.
  }

  function report() {
    const t = now(), start = dayStart(t), end = start + DAY;
    const all = store.list('commitments');
    const promised = all.filter((c) => (c.due >= start && c.due < end) || c.createdAt >= start);
    const done = all.filter((c) => c.status === 'done' && c.doneAt >= start);
    const missed = all.filter((c) => c.status === 'missed' && c.due >= start - 2 * DAY);
    const list = (xs) => xs.map((c) => `- ${label(c)}`).join('\n');
    return [`Promised ${promised.length}, done ${done.length} today.`,
      done.length && `Done:\n${list(done)}`,
      promised.some((c) => c.status === 'open') && `Still open:\n${list(promised.filter((c) => c.status === 'open'))}`,
      missed.length && `Missed:\n${list(missed)}`].filter(Boolean).join('\n');
  }

  function summary() {
    const t = now(), weekAgo = t - 7 * DAY, end = dayStart(t) + DAY;
    const all = store.list('commitments');
    return {
      open: all.filter((c) => c.status === 'open').length,
      dueToday: all.filter((c) => c.status === 'open' && c.due < end).length,
      missedThisWeek: all.filter((c) => c.status === 'missed' && c.due >= weekAgo).length,
      doneThisWeek: all.filter((c) => c.status === 'done' && c.doneAt >= weekAgo).length,
    };
  }

  function tick() {
    const s = cfg(), t = now();
    if (!s.enabled || stop.active()) return;
    const quiet = inQuiet(t, s.quietHours), away = isAway();
    for (const c of open()) {
      if (t - c.due > DAY) { store.patch('commitments', c.id, { status: 'missed' }); react('disappointed'); continue; }
      const level = ladderStep(c, t, { ladderMin: s.ladderMin, quiet, away });
      if (!level) continue;
      store.patch('commitments', c.id, { level, lastNudgeAt: t });
      act(level, c);
    }
    // L6: the daily report, once a day from dailyReportHour.
    const today = new Date(t).toDateString();
    if (new Date(t).getHours() >= (s.dailyReportHour ?? 21) && s.reportedOn !== today) {
      store.setSettings({ coach: { ...cfg(), reportedOn: today } });
      const r = report();
      if (!/^Promised 0, done 0 today\.$/.test(r)) tell(r, { urgent: true });
    }
  }

  function nudge(text, { level = 1 } = {}) {
    const s = cfg(), t = now();
    if (!s.enabled || stop.active()) return 'stopped';
    if (inQuiet(t, s.quietHours)) return 'quiet';
    if (isAway()) return 'away'; // a pet bubble no one is there to see is not a nudge
    if (t - lastMindNudge < 30 * MIN) return 'throttled';
    lastMindNudge = t;
    const msg = line(text);
    if (Math.min(level, 2) >= 2) mindNag = { text: msg, until: t + 10 * MIN }; // mind never goes past the bounce
    else petSay(msg);
    return 'sent';
  }

  function nag() {
    const s = cfg(), t = now();
    if (!s.enabled || stop.active() || inQuiet(t, s.quietHours)) return null;
    if (mindNag && t < mindNag.until) return { level: 2, text: mindNag.text };
    const c = open().filter((x) => x.level >= 2).sort((a, b) => b.level - a.level)[0];
    return c ? { level: c.level, text: `${label(c)} is overdue` } : null;
  }

  const findOpen = (n) => open().find((c) => c.n === Number(n));
  const command = {
    help: 'pc promise <text> by <when> - a promise Ollie holds you to\npc done <n> / pc drop <n> - close a promise\npc promises - open promises\npc focus [min] - focus block, games get closed\npc report - promised versus done today',
    run(verb, arg) {
      if (verb === 'promise') {
        const m = arg.match(/^(.+)\s+by\s+(.+)$/i);
        const due = m && parseDue(m[2], now());
        if (!due || !line(m[1])) return USAGE;
        const c = add({ text: m[1], due, source: 'user' });
        return `Promise #${c.n}: ${c.text}, due ${when(due)}. I'll hold you to it.`;
      }
      if ((verb === 'done' || verb === 'drop') && /^\d+$/.test(arg)) {
        const c = findOpen(arg);
        if (!c) return `No open promise #${arg}.`;
        setStatus(c.id, verb === 'done' ? 'done' : 'dropped');
        return verb === 'done' ? `Done: ${label(c)}. Nice.` : `Dropped: ${label(c)}.`;
      }
      if (verb === 'promises' && !arg) return open().sort((a, b) => a.due - b.due).map((c) => `${label(c)} (due ${when(c.due)})`).join('\n') || 'No open promises.';
      if (verb === 'focus' && /^(\d+)?$/.test(arg)) return startFocus(arg || cfg().focusMin, 'Focus (pc focus)');
      if (verb === 'report' && !arg) return report();
    },
  };

  const handlers = {
    getCoach: () => {
      const { stopPhraseHash, ...s } = cfg();
      return { ...s, customPhrase: !!stopPhraseHash, standingDown: stop.active(), summary: summary(), report: report(),
        commitments: [...open().sort((a, b) => a.due - b.due), ...store.list('commitments', (c) => c.status !== 'open').sort((a, b) => b.due - a.due)].slice(0, 100),
        focus: store.list('focus').at(-1) ?? null };
    },
    commitmentAdd: ({ text, due } = {}) => {
      const d = typeof due === 'number' ? due : parseDue(due, now());
      if (!d) return { error: USAGE };
      try { return add({ text, due: d, source: 'user' }); } catch (e) { return { error: e.message }; }
    },
    commitmentSet: (id, status) => setStatus(id, status),
    focusStart: (min, reason) => startFocus(min, reason),
    focusEnd: endFocus,
    coachStandDown: standDown,
    coachSetStopPhrase: (text) => stop.setPhrase(text) ? 'Custom stop phrase set.' : 'Use at least 3 words.',
    coachSave: (partial) => { store.setSettings({ coach: { ...cfg(), ...safeCoachPatch(partial) } }); return true; },
  };

  return {
    start() {
      tick(); sweep().catch((e) => log(`focus sweep failed: ${e.message}`));
      timers = [setInterval(tick, 60000), setInterval(() => sweep().catch((e) => log(`focus sweep failed: ${e.message}`)), 20000)];
      timers.forEach((x) => x.unref?.());
    },
    stop() { timers.forEach(clearInterval); timers = []; },
    tick, sweep, stopCheck, standingDown: () => stop.active(), nudge, nag, add, completeByRef, setStatus, startFocus, endFocus,
    summary, report, command, handlers,
    tray: [{ label: 'Stand down 2 h', click: () => notify(standDown()) }],
  };
}
