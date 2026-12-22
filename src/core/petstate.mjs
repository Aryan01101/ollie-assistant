// Picks the single most important pet state from the board. Pure; no imports so the UI can reuse it.
const ACTIVITY_RANK = ['rendering', 'coding', 'researching', 'thinking'];
export const MOODS = ['content', 'proud', 'fired_up', 'curious', 'worried', 'disappointed', 'sleepy'];
export const REACTIONS = ['proud', 'disappointed', 'fired_up'];

export function derivePetState({ tasks = [], cards = [], missions = [], now = Date.now(), idleSec = 0, looking = false, launching = false, hour = new Date(now).getHours(), mood, nag, reaction, day }) {
  const work = tasks
    .filter((t) => t.status === 'working')
    .map((t) => ({ t, rank: ACTIVITY_RANK.indexOf(t.activity) < 0 ? ACTIVITY_RANK.length - 1 : ACTIVITY_RANK.indexOf(t.activity) }))
    .sort((a, b) => a.rank - b.rank);
  const count = work.length;
  // Nothing working: the hover bubble shows the Level, today's progress and the next task instead (day: {done, total, top, level}).
  const lv = day?.level ? `Lv ${day.level}` : '';
  const bubble = work[0]?.t.title || (day?.total ? `${lv ? `${lv} · ` : ''}${day.done}/${day.total} done${day.top ? ` · Next: ${day.top}` : ''}` : lv);
  // v1 callers pass none of the v2 inputs and keep the v1 shape; main always passes them.
  const v2 = mood !== undefined || nag !== undefined || reaction !== undefined;
  const expr = v2 ? { mood: MOODS.includes(mood) ? mood : 'content', reaction: REACTIONS.includes(reaction) ? reaction : null } : {};
  const out = (state, b = bubble) => ({ state, count, bubble: b, ...expr });

  if (tasks.some((t) => t.status === 'failed' && now - (t.endedAt || 0) <= 60_000)) return out('error');
  if (cards.some((c) => c.status === 'pending')) return out('waiting');
  if (nag?.level >= 2) return out('nagging', String(nag.text ?? ''));
  if (looking) return out('looking');
  if (launching) return out('launching');
  const doneAt = (m) => m.endedAt ?? Math.max(0, ...tasks.filter((t) => t.missionId === m.id).map((t) => t.endedAt || 0));
  if (missions.some((m) => m.status === 'done' && now - doneAt(m) <= 10_000)) return out('celebrating');
  if (count) return out(ACTIVITY_RANK[work[0].rank]);
  if (hour < 6 || idleSec >= 1800) return out('sleeping');
  return out('idle');
}
