// Alarm text parsing and a 15 s checker over the store's 'alarms' collection.
const UNIT_MS = { s: 1000, m: 60000, h: 3600000 };

export function parseAlarm(text, now = new Date()) {
  const s = String(text).trim();
  const rel = s.match(/^(?:remind me\s+|alarm\s+)?in\s+(\d+(?:\.\d+)?)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)\b\s*(?:to\s+)?(.*)$/i);
  if (rel) {
    return { at: new Date(now.getTime() + Number(rel[1]) * UNIT_MS[rel[2][0].toLowerCase()]), label: rel[3].trim() || 'Alarm' };
  }
  const abs = s.match(/^(?:alarm|remind me)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b\s*(?:to\s+)?(.*)$/i);
  if (!abs) return null;
  let h = Number(abs[1]);
  const min = Number(abs[2] || 0), ap = abs[3]?.toLowerCase();
  if (min > 59 || h > (ap ? 12 : 23) || (ap && h === 0)) return null;
  if (ap) h = (h % 12) + (ap === 'pm' ? 12 : 0);
  const at = new Date(now);
  at.setHours(h, min, 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  return { at, label: abs[4].trim() || 'Alarm' };
}

export function createAlarms({ store, fire }) {
  let timer = null;
  const check = () => {
    const now = Date.now();
    for (const a of store.list('alarms', (x) => !x.fired && new Date(x.at).getTime() <= now)) {
      fire(store.patch('alarms', a.id, { fired: true }));
    }
  };
  return {
    add: (at, label = 'Alarm') => store.put('alarms', { at: new Date(at).toISOString(), label, fired: false }),
    start() { check(); timer ??= setInterval(check, 15000); },
    stop() { clearInterval(timer); timer = null; },
  };
}
