// When Ollie may speak up unasked (owner sits down, a game closes). Pure: main gathers the facts and keeps the history.
// A nudge is only ever a pet bubble.
import { dayKey, hhmm } from './dayplan.mjs';

const MIN = 60000;
export const MAX_A_DAY = 3, MAX_IGNORED = 2, SAME_KIND_GAP = 120 * MIN, IGNORED_AFTER = 10 * MIN;
const inQuiet = (t, [a, b]) => { const h = new Date(t).getHours(); return a === b ? false : a < b ? h >= a && h < b : h >= a || h < b; };

// Ignored: nothing came of it (companion not opened, no task touched) within 10 min.
export const ignored = (n, now) => !n.acted && now - n.at >= IGNORED_AFTER;

// history: earlier nudges [{at, kind, acted}]. -> { ok, reason } (reason is a word for the log, never content).
export function shouldNudge({ now, kind, history = [], quietHours = [23, 7], gaming = false, focus = false, fullscreen = false }) {
  const no = (reason) => ({ ok: false, reason });
  if (inQuiet(now, quietHours)) return no('quiet');
  if (gaming) return no('gaming');
  if (focus) return no('focus');
  if (fullscreen) return no('fullscreen');
  const today = history.filter((n) => dayKey(n.at) === dayKey(now));
  if (today.length >= MAX_A_DAY) return no('cap');
  if (today.filter((n) => ignored(n, now)).length >= MAX_IGNORED) return no('ignored');
  if (today.some((n) => n.kind === kind && now - n.at < SAME_KIND_GAP)) return no('recent');
  return { ok: true, reason: 'ok' };
}

// The bubble: kind and short, no guilt. tasks: today's list.
export function nudgeLine(tasks = []) {
  const open = tasks.filter((t) => t.status === 'open');
  if (!open.length) return '';
  const done = tasks.filter((t) => t.status === 'done').length;
  return `${done ? `${done}/${tasks.length} done. ` : ''}Next: ${open[0].title}`;
}

// The morning plan ("pc when 10:00"): due from its time for 2 hours, once. -> { task, line } | null. The planned task, or the
// first open one if that is closed already; nothing when the day has nothing open.
export const PLAN_LATE = 120 * MIN;
export function planDue(day, now) {
  const p = day?.plan;
  if (!p?.at || p.sent || now < p.at || now - p.at > PLAN_LATE) return null;
  const open = (day.tasks || []).filter((t) => t.status === 'open'), task = open.find((t) => t.id === p.taskId) || open[0];
  return task ? { task, line: `${now - p.at < 5 * MIN ? 'It’s' : 'You planned'} ${hhmm(p.at)}: ${task.title}` } : null;
}
