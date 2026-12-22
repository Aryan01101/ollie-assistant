// Usage telemetry, local only: counts per feature key per local day, for the scorecard and the monthly prune.
// Privacy: only names matching NAME are kept; anything else is dropped, never trimmed, so free text from the bar or chat cannot leak in.
const KINDS = ['page', 'act', 'cmd', 'bar', 'chat', 'feature'];
const NAME = /^[a-z0-9_-]{1,40}$/;
const KEEP_DAYS = 120;

const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// First local day inside a window of `days` days ending today.
const since = (now, days) => { const d = new Date(now); d.setDate(d.getDate() - days + 1); return ymd(d.getTime()); };

export function createUsage({ store, now = Date.now, flushMs = 60000 }) {
  let buf = new Map(); // key -> { kind, name, days: { day: n }, lastAt }

  function track(kind, name) {
    if (!KINDS.includes(kind) || typeof name !== 'string') return false;
    const n = name.toLowerCase();
    if (!NAME.test(n)) return false;
    const key = `${kind}:${n}`, t = now(), day = ymd(t);
    const b = buf.get(key) || { kind, name: n, days: {}, lastAt: 0 };
    b.days[day] = (b.days[day] || 0) + 1;
    b.lastAt = t;
    buf.set(key, b);
    return true;
  }

  function flush() {
    const pending = buf; buf = new Map();
    const cut = since(now(), KEEP_DAYS);
    const recs = new Map(store.list('usage').map((r) => [r.key, r]));
    for (const [key, b] of pending) {
      const r = recs.get(key) || { id: key, key, kind: b.kind, name: b.name, days: {}, lastAt: 0 };
      const days = { ...r.days };
      for (const [d, n] of Object.entries(b.days)) days[d] = (days[d] || 0) + n;
      recs.set(key, { ...r, days, lastAt: Math.max(r.lastAt, b.lastAt), dirty: true });
    }
    for (const r of recs.values()) {
      const days = Object.fromEntries(Object.entries(r.days).filter(([d]) => d >= cut));
      const dirty = r.dirty || Object.keys(days).length !== Object.keys(r.days).length;
      if (dirty) { const { dirty: _, ...rec } = r; store.put('usage', { ...rec, days }); }
    }
  }

  const timer = setInterval(flush, flushMs);
  timer.unref?.();

  function summary({ days = 30 } = {}) {
    flush();
    const cut = since(now(), days);
    return store.list('usage')
      .map((r) => ({ key: r.key, kind: r.kind, name: r.name, lastAt: r.lastAt,
        count: Object.entries(r.days).reduce((s, [d, n]) => s + (d >= cut ? n : 0), 0) }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count);
  }

  function unused(keys, { days = 30 } = {}) {
    const used = new Set(summary({ days }).map((r) => r.key));
    return keys.filter((k) => !used.has(k));
  }

  return { track, flush, stop() { clearInterval(timer); flush(); }, summary, unused };
}
