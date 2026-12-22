// The evening close-out: one pet bubble at the coach's report hour with the day's count, today's XP, the streak (positive
// words only) and tomorrow's first task. Away -> the same line goes out through tell (WhatsApp). Pure: main.mjs wires it.
import { dayKey, dayStart, aboutTime } from './dayplan.mjs';
import { xpEvents, capped, levelOf, bosses } from './levels.mjs';

const inQuiet = (t, [a, b] = [23, 7]) => { const h = new Date(t).getHours(); return a === b ? false : a < b ? h >= a && h < b : h >= a || h < b; };

// -> 'pet' | 'tell' | null. Gaming or paused waits (it is checked again each minute until quiet hours); away goes by message.
export function closeoutDue({ now, reportHour = 21, quietHours = [23, 7], lastDate = '', away = false, gaming = false, paused = false }) {
  if (lastDate === dayKey(now) || new Date(now).getHours() < reportHour || inQuiet(now, quietHours) || paused) return null;
  if (away) return 'tell';
  return gaming ? null : 'pet';
}

// XP earned today, after the same daily cap the Level uses (s: the level inputs).
export function xpToday(s, { now, quietHours = [23, 7] }) {
  const k = dayKey(now);
  return Math.round(capped(xpEvents(s), { days: s.days, quietHours }).events.filter((e) => dayKey(e.at) === k).reduce((n, e) => n + e.xp, 0));
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// tasks: today's list; week: levels' weeks(); xp / streak: false when that motivation switch is off. Nothing here blames.
export function closeoutLine({ tasks = [], xp = 0, week = null, tomorrow = '', show = {} }) {
  const done = tasks.filter((t) => t.status === 'done').length;
  const head = done ? `Day closed: ${plural(done, 'task')} done` : 'Day closed';
  const parts = [`${head}${show.xp !== false && xp > 0 ? `, +${xp} XP` : ''}.`];
  if (show.streak !== false && week) {
    if (week.streak) parts.push(`Streak: ${plural(week.streak, 'week')}.`);
    else if (week.activeDays) parts.push(`${plural(week.activeDays, 'active day')} this week.`);
  }
  if (tomorrow) parts.push(`Tomorrow starts with: ${tomorrow}.`);
  return parts.join(' ');
}

// ---- The Sunday review: once a week, Sunday from the report hour, same routes as the close-out.
export const reviewDue = (o) => (new Date(o.now).getDay() === 0 ? closeoutDue(o) : null);
export const REVIEW_ASK = 'What’s the one thing next week must include? Reply pc next <text>.';

// s: the level inputs. The last 7 days (Monday to Sunday on a Sunday).
// -> lines: the week in numbers, one per featured boss, the question. Progress only, never a miss.
export function reviewLines(s, { now, quietHours = [23, 7], show = {} }) {
  const d = new Date(dayStart(now)); d.setDate(d.getDate() - 6);
  const from = d.getTime(), inW = (t) => t >= from && t <= now;
  const done = (s.days || []).flatMap((x) => (x.tasks || []).map((t) => ({ ...t, at: Number.isFinite(t.at) ? t.at : dayStart(`${x.date}T12:00:00`) }))).filter((t) => t.status === 'done' && inW(t.at));
  const { events } = capped(xpEvents(s), { days: s.days, quietHours });
  const before = events.filter((e) => e.at < from).reduce((n, e) => n + e.xp, 0), xp = Math.round(events.filter((e) => inW(e.at)).reduce((n, e) => n + e.xp, 0));
  const lv0 = levelOf(before).level, lv1 = levelOf(before + xp).level, claims = (s.claims || []).filter((c) => inW(c.at)).length;
  const head = [done.length ? plural(done.length, 'task') + ' done' : '',
    show.xp !== false && xp > 0 ? `+${xp} XP${lv1 > lv0 ? `, Level ${lv0} → ${lv1}` : ''}` : '',
    claims ? plural(claims, 'claim') : ''].filter(Boolean);
  const out = [head.length ? `Week in review: ${head.join(', ')}.` : 'Week in review: a quiet week, and that’s allowed.'];
  if (show.bosses !== false) {
    for (const b of bosses(s.goals, s.backlog, s.claims).featured) {
      const hit = (s.backlog || []).filter((x) => x.goalId === b.id && x.status === 'done' && inW(x.doneAt)).reduce((n, x) => n + x.minutes, 0);
      if (b.max) out.push(`${b.title}: ${hit ? `${aboutTime(hit)} of HP down, ` : ''}${100 - b.progress}% left.`);
    }
  }
  out.push(REVIEW_ASK);
  return out;
}
