// What the phone / second-computer web app sees (remote-server's /day, /needs, /chat): small views of app state, so only the fields
// the app shows leave this PC. Pure: main.mjs passes the stores in.

// n is the list position, the same number "pc did <n>" uses.
export const dayView = (p) => ({ date: p.date, kind: p.kind, quiet: !!p.quiet,
  tasks: (p.day?.tasks || []).map((t, i) => ({ n: i + 1, title: t.title, minutes: t.minutes, status: t.status, why: t.why || '' })) });

export const needsView = (cards = [], tasks = []) => cards.filter((c) => c.status === 'pending').sort((a, b) => a.n - b.n)
  .map((c) => ({ n: c.n, title: tasks.find((t) => t.id === c.taskId)?.title || c.tool || 'A step', summary: c.summary || '', category: c.category || '' }));

// The companion's thread: oldest first, the last 30.
export const chatView = (chats = [], max = 30) => chats.filter((m) => m.text).sort((a, b) => a.at - b.at).slice(-max)
  .map(({ role, text, at }) => ({ role, text, at }));

export const levelView = (s) => ({ level: s.level, xp: s.xp, into: s.into, need: s.need, rank: s.rank.rank, next: s.rank.next, stats: s.stats, week: s.week });
