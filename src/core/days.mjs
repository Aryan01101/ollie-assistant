// The daily cycle around dayplan.mjs: builds today's list at the first wake after quiet hours (or at start), keeps it in
// store 'days', handles Done / Skip / Tomorrow / Hold me to it and the busy / free toggle, refills goal backlogs with a lean
// model job, and adds the day's count to the coach's evening report. Daily tasks are not promises: only "Hold me to it" makes one.
import { planDay, capacity, dayKind, dayKey, dayStart, morningLine, taskLines, aboutTime, backlogPrompt, parseBacklog, goalProgress, needsBacklog, parseWhen, hhmm } from './dayplan.mjs';
import { motivationOn, vitalityOf } from './levels.mjs';
import { levelInputs } from './claims.mjs';

const MIN = 60000, DAY = 24 * 60 * MIN;
const inQuiet = (t, [a, b] = [23, 7]) => { const h = new Date(t).getHours(); return a === b ? false : a < b ? h >= a && h < b : h >= a || h < b; };
const REPORT = /^Promised \d+, done \d+ today\./;

// deps: { store, ask(prompt, {kind, model}) -> text, tell, coach: () => coach|null, calendar: {isSignedIn, events} | null, now, log }
export function createDays({ store, ask = null, tell = () => {}, coach = () => null, calendar = null, now = Date.now, log = () => {} }) {
  const cfg = () => store.getSettings().coach ?? {};
  const quiet = () => cfg().quietHours || [23, 7];
  const on = (key) => motivationOn(store.getSettings(), key); // the switches on Coach > How Ollie motivates you
  const today = () => store.list('days', (d) => d.date === dayKey(now()))[0] || null;
  let cal = { at: 0, from: 0, list: null }, filling = false, timer = null;

  // Events for a day: null when no calendar is connected (the planner then goes by weekday / weekend).
  const eventsOn = (date) => (cal.list ? cal.list.filter((e) => e.end > dayStart(date) && e.start < dayStart(date) + DAY) : null);
  async function refreshEvents(force = false) {
    if (!calendar || (!force && now() - cal.at < 30 * MIN)) return;
    try {
      if (!(await calendar.isSignedIn())) { cal = { at: now(), list: null }; return; }
      const from = dayStart(now());
      cal = { at: now(), list: await calendar.events(from, from + 8 * DAY) };
    } catch (e) { log(`calendar read failed: ${e.message}`); cal.at = now(); } // keep the last good list
  }

  const inputs = (date) => ({
    goals: store.list('goals', (g) => g.status === 'active'), backlog: store.list('backlog'), commitments: store.list('commitments'),
    events: eventsOn(date), history: store.list('days').filter((d) => d.date < dayKey(date)).slice(-7),
  });
  // The Sunday review's "pc next" pick ('reviews' store): from the day after it was given, for a week, until a day plans it.
  const mustFor = (date) => {
    const k = dayKey(date), r = store.list('reviews', (x) => x.next && x.date < k && (!x.placedOn || x.placedOn === k) && dayStart(date) - dayStart(x.at) <= 7 * DAY).at(-1);
    return r ? { id: r.id, text: r.next } : null;
  };
  const placed = (tasks) => { for (const t of tasks) if (t.key.startsWith('n:') && !store.get('reviews', t.key.slice(2))?.placedOn) store.patch('reviews', t.key.slice(2), { placedOn: dayKey(now()) }); };
  const plan = (date, extra = {}) => planDay({ date, now: now(), ...inputs(date), settings: { quietHours: quiet(), must: mustFor(date), ...extra } });

  // Low Vitality (3+ late nights or long days in two weeks) makes the day lighter; a failed read just plans a normal day.
  const lowVitality = () => { try { return vitalityOf(levelInputs(store), { now: now(), quietHours: quiet() }).low; } catch (e) { log(`vitality read failed: ${e.message}`); return false; } };

  function build() {
    const t = now(), light = lowVitality();
    const d = store.put('days', { date: dayKey(t), dayType: null, light, tasks: plan(t, { light }), builtAt: t, asked: [], reported: false, moreAsked: false });
    placed(d.tasks);
    if (on('morning')) tell(morningLine(d.tasks, { light, ask: on('plan') }));
    return d;
  }

  // busy: keep what is closed, re-plan the rest lighter. free: keep everything, add 1-3 more.
  function replan(mode) {
    const d = today() || build();
    const closed = d.tasks.filter((x) => x.status !== 'open');
    if (mode === 'busy') {
      const tasks = [...closed, ...plan(now(), { dayType: 'busy', exclude: closed.map((x) => x.key) })];
      store.patch('days', d.id, { dayType: 'busy', tasks });
      return `Lighter day: ${tasks.filter((x) => x.status === 'open').length} small tasks left.`;
    }
    if (mode === 'refresh') { // after a backlog refill: open tasks the user hasn't touched get the new steps
      store.patch('days', d.id, { tasks: [...closed, ...plan(now(), { dayType: d.dayType, light: d.light, exclude: closed.map((x) => x.key) })] });
      return '';
    }
    const more = plan(now(), { dayType: 'free', exclude: d.tasks.map((x) => x.key) }).slice(0, 3);
    store.patch('days', d.id, { dayType: 'free', tasks: [...d.tasks, ...more], moreAsked: false });
    placed(more);
    return more.length ? `Added ${more.length} task${more.length === 1 ? '' : 's'}, about ${aboutTime(more.reduce((n, x) => n + x.minutes, 0))}.` : 'No room left before quiet hours. Enjoy the evening.';
  }

  function finish(t) {
    if (t.backlogId && store.get('backlog', t.backlogId)?.status === 'open') {
      const b = store.patch('backlog', t.backlogId, { status: 'done', doneAt: now() });
      const p = goalProgress(b.goalId, store.list('backlog'));
      if (p != null && store.get('goals', b.goalId)) store.patch('goals', b.goalId, { progress: p, updatedAt: now() }); // the user's own work moves it, never the mind
    }
    if (t.commitmentId && store.get('commitments', t.commitmentId)?.status === 'open') coach()?.setStatus(t.commitmentId, 'done');
    if (t.held) coach()?.completeByRef(`day:${t.id}`);
  }

  function action(op, id) {
    if (op === 'busy' || op === 'free') return replan(op);
    const d = today();
    const t = d?.tasks.find((x) => x.id === id);
    if (!t) return { error: 'That task is no longer on today’s list.' };
    if (op === 'hold') {
      const c = coach();
      if (!c) return { error: 'The coach is off, so there is nothing to hold you to it.' };
      if (t.held) return 'Already a promise.';
      const due = Math.max(new Date(now()).setHours(21, 0, 0, 0), now() + 60 * MIN);
      const p = c.add({ text: t.title, due, source: 'user', ref: `day:${t.id}`, goalId: t.goalId ?? null });
      store.patch('days', d.id, { tasks: d.tasks.map((x) => (x.id === id ? { ...x, held: p.n } : x)) });
      return `Promise #${p.n}: ${t.title}. I'll hold you to it.`;
    }
    const status = { done: 'done', skip: 'skipped', tomorrow: 'moved' }[op];
    if (!status) return { error: `Unknown action ${op}` };
    if (t.status !== 'open') return null;
    const tasks = d.tasks.map((x) => (x.id === id ? { ...x, status, at: now() } : x));
    store.patch('days', d.id, { tasks });
    if (status === 'done') finish(t);
    if (!tasks.some((x) => x.status === 'open') && !d.moreAsked && tasks.some((x) => x.status === 'done')) {
      store.patch('days', d.id, { moreAsked: true });
      tell('All of today’s tasks are done. Want more? Press "I have free time" on Home.');
    }
    return { done: 'Done. Nice.', skipped: 'Skipped for today.', moved: 'Moved to tomorrow.' }[status];
  }

  // One model job per goal per day, never in quiet hours, one at a time. It only adds steps; it never sets a goal's %.
  async function fillBacklog() {
    const d = today();
    if (!ask || filling || !d || inQuiet(now(), quiet())) return;
    const goals = store.list('goals', (g) => g.status === 'active' && !d.asked.includes(g.id) && needsBacklog(g.id, store.list('backlog')));
    if (!goals.length) return;
    filling = true;
    let added = 0;
    try {
      for (const g of goals) {
        if (inQuiet(now(), quiet())) break;
        store.patch('days', d.id, { asked: [...(today()?.asked || []), g.id] });
        const mine = store.list('backlog', (b) => b.goalId === g.id);
        try {
          const rows = parseBacklog(await ask(backlogPrompt(g, mine.filter((b) => b.status === 'done').slice(-10), dayKey(now())), { kind: 'backlog' }),
            g.id, mine.reduce((n, b) => Math.max(n, b.order + 1), 0));
          const have = new Set(mine.map((b) => b.title.toLowerCase()));
          for (const r of rows) if (!have.has(r.title.toLowerCase())) { store.put('backlog', { ...r, createdAt: now() }); added++; }
        } catch (e) { log(`backlog for a goal failed: ${e.message}`); }
      }
    } finally { filling = false; }
    if (added && today() && !today().tasks.some((x) => x.status !== 'open')) replan('refresh');
  }

  // For the coach's 21:00 report (main wraps coach's tell): the day's done / skipped count.
  const dayLine = (d) => {
    const n = (s) => d.tasks.filter((x) => x.status === s).length, left = n('open');
    return `Today's tasks: done ${n('done')} of ${d.tasks.length}, skipped ${n('skipped')}${n('moved') ? `, moved ${n('moved')}` : ''}${left ? `, ${left} left` : ''}.`;
  };
  function withReport(text) {
    const d = today();
    if (!REPORT.test(String(text)) || !d?.tasks.length || d.reported) return text;
    store.patch('days', d.id, { reported: true });
    return `${text}\n${dayLine(d)}`;
  }

  async function tick() {
    const t = now();
    if (inQuiet(t, quiet()) || !on('dailyList')) return;
    await refreshEvents();
    const d = today() || build();
    fillBacklog().catch((e) => log(`backlog fill failed: ${e.message}`));
    // The coach skips an empty report ("Promised 0, done 0"): then the day's line goes on its own.
    if (new Date(t).getHours() >= (cfg().dailyReportHour ?? 21) && cfg().reportedOn === new Date(t).toDateString() && d.tasks.length && !d.reported) {
      store.patch('days', d.id, { reported: true });
      tell(dayLine(d));
    }
  }

  // The coming week, one line per day: tasks and hours (a projection; tomorrow's real list is made tomorrow morning).
  function week() {
    const t = now(), out = [], d = today(), used = []; // goal steps shown on an earlier day count as done later in the week
    for (let i = 0; i < 7; i++) {
      const date = new Date(dayStart(t)); date.setDate(date.getDate() + i);
      const morning = new Date(date).setHours(quiet()[1] ?? 7, 0, 0, 0);
      const tasks = i === 0 && d ? d.tasks : planDay({ date: date.getTime(), now: i === 0 ? t : morning, ...inputs(date.getTime()), history: [],
        settings: { quietHours: quiet(), must: mustFor(date), exclude: [...used] } });
      used.push(...tasks.filter((x) => x.backlogId || x.key.startsWith('n:')).map((x) => x.key));
      out.push({ date: dayKey(date), kind: i === 0 && d?.dayType ? d.dayType : dayKind({ date, events: eventsOn(date), quietHours: quiet() }),
        count: tasks.length, minutes: tasks.reduce((n, x) => n + x.minutes, 0), top: tasks[0]?.title || '' });
    }
    return out;
  }

  const getDayPlan = () => {
    const d = today(), t = now();
    return { date: dayKey(t), quiet: inQuiet(t, quiet()), day: d, kind: d?.dayType || dayKind({ date: t, events: eventsOn(t), quietHours: quiet() }),
      capacity: capacity({ date: t, events: eventsOn(t), quietHours: quiet(), dayType: d?.dayType }), calendar: cal.list != null, week: week() };
  };

  // The day by reply: WhatsApp when away, chat or the bar at the PC. Not "done": "pc done <n>" is the coach's, for promises.
  const VERB = { did: 'done', skip: 'skip', later: 'tomorrow' };
  const command = {
    help: 'pc today - today\'s tasks, numbered\npc did <n> / pc skip <n> / pc later <n> - task n done, skipped, or moved to tomorrow\npc busy / pc free - a lighter day / a few more tasks'
      + '\npc when <time or cue> - when you will start the first open task (pc when 10:00, pc when after lunch)\npc next <text> - the one thing next week must include',
    run(verb, arg) {
      if ((verb === 'busy' || verb === 'free') && !arg) return replan(verb);
      if (verb === 'next') return next(arg);
      const d = today();
      if (verb === 'when') {
        const t = d?.tasks.find((x) => x.status === 'open');
        if (!t) return 'Nothing open today.';
        const w = parseWhen(arg, now());
        if (w.error) return w.error;
        if (w.at && inQuiet(w.at, quiet())) return 'That is in quiet hours. Pick a time before they start.';
        store.patch('days', d.id, { plan: { taskId: t.id, at: w.at ?? null, cue: w.cue ?? '', sent: false } });
        return w.at ? `Planned: ${t.title} at ${hhmm(w.at)}. I'll remind you then.` : `Noted: ${t.title}, ${w.cue}.`;
      }
      if (verb === 'today' && !arg) {
        if (!d?.tasks.length) return inQuiet(now(), quiet()) ? 'Quiet hours. Today’s tasks come when they end.' : 'Nothing planned for today.';
        const left = d.tasks.filter((x) => x.status === 'open');
        if (!left.length) return 'All of today’s tasks are done. Send pc free for more.';
        return `Today (${d.dayType || dayKind({ date: now(), events: eventsOn(now()), quietHours: quiet() })} day): ${left.length} of ${d.tasks.length} left, about ${aboutTime(left.reduce((n, x) => n + x.minutes, 0))}.\n${taskLines(d.tasks)}\nReply pc did <n> when done.`;
      }
      if (!VERB[verb] || !/^\d{1,2}$/.test(arg)) return undefined;
      const t = d?.tasks[Number(arg) - 1];
      if (!t) return `No task ${arg} today. Send pc today for the list.`;
      if (t.status !== 'open') return `Task ${arg} is already closed.`;
      const r = action(VERB[verb], t.id);
      return typeof r === 'string' ? r : r?.error || '';
    },
  };

  // "pc next <text>": kept on the latest Sunday review (or a row of its own); the next free or normal day plans it at 88.
  function next(arg) {
    const text = String(arg ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const r = store.list('reviews').at(-1), fresh = r && now() - r.at < 7 * DAY && !r.placedOn;
    if (!text) return fresh && r.next ? `Next week includes: ${r.next}.` : 'Reply pc next <the one thing next week must include>.';
    if (fresh) store.patch('reviews', r.id, { next: text });
    else store.put('reviews', { date: dayKey(now()), at: now(), via: 'reply', next: text });
    return `Noted: ${text}. It goes on the next free or normal day's list.`;
  }

  return {
    command,
    start() { tick().catch((e) => log(`day plan tick failed: ${e.message}`)); timer = setInterval(() => tick().catch((e) => log(`day plan tick failed: ${e.message}`)), 60000); timer.unref?.(); },
    stop() { clearInterval(timer); },
    tick, build, replan, action, fillBacklog, withReport, week, refreshEvents,
    handlers: { getDayPlan, dayAction: (op, id) => action(op, id) },
  };
}
