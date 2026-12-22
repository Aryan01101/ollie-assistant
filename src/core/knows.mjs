// "What Ollie knows about you": one list built from every store that shapes Ollie's behaviour, each item with where it
// came from and when, plus the owner profile (settings.owner). Forget and Edit go through the owning module or the store,
// never by writing the JSON files. Protected core (identity.md, the coach's promises) is listed read-only.
import { DEFAULT_SETTINGS } from './store.mjs';

// No timezone in config.user: this PC's zone.
export const OWNER_DEFAULTS = Object.freeze({ ...DEFAULT_SETTINGS.owner, timezone: DEFAULT_SETTINGS.owner.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone });
const PROTECTED_NOTE = 'Part of Ollie’s protected core: it can only change through a reviewed upgrade.';
const lines = (v) => String(v ?? '').split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
const short = (s, n = 300) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// Settings that describe the owner. edit: how the hub edits it ('text', 'lines', or a route that already has the form).
const SETTINGS = {
  location: { title: 'Where the scout looks', get: (s) => s.scout?.location || '', edit: 'text', set: (s, v) => ({ scout: { ...s.scout, location: v } }),
    check: (v) => (v.length <= 80 ? '' : 'Keep the place under 80 characters.'), reset: (s) => ({ scout: { ...s.scout, location: DEFAULT_SETTINGS.scout.location } }), source: 'Settings · Scout' },
  queries: { title: 'Searches the scout runs', get: (s) => (s.scout?.queries || []).join(', '), edit: 'lines', set: (s, v) => ({ scout: { ...s.scout, queries: v } }),
    check: (v) => (v.length <= 10 && v.every((q) => q.length <= 120) ? '' : 'Up to 10 searches, each under 120 characters.'), reset: (s) => ({ scout: { ...s.scout, queries: DEFAULT_SETTINGS.scout.queries } }), source: 'Settings · Scout' },
  blockApps: { title: 'Windows Ollie never looks at', get: (s) => (s.blockApps || []).join(', '), edit: 'lines', set: (_s, v) => ({ blockApps: v }),
    check: (v) => (v.length <= 50 && v.every((q) => q.length <= 80) ? '' : 'Up to 50 names, each under 80 characters.'), reset: () => ({ blockApps: DEFAULT_SETTINGS.blockApps }), source: 'Settings · Senses' },
  quietHours: { title: 'Quiet hours', get: (s) => { const [a, b] = s.coach?.quietHours || [23, 7]; return `${a}:00 to ${b}:00, no nudges or messages`; }, edit: '#settings', source: 'Settings · Coaching limits' },
};

// Pure: the stores in, the groups the hub shows out. Each item: { key, text, source, at, edit, forget, locked }.
export function knowsList({ settings = {}, goals = [], journal = [], chats = [], commitments = [], identity = '' } = {}) {
  const g = [];
  const add = (title, note, items) => { if (items.length) g.push({ title, note, items }); };
  add('Who Ollie is', PROTECTED_NOTE, [{ key: 'identity', text: short(identity.replace(/^#.*$/gm, ''), 240) || 'Ollie’s identity and rules', source: 'core/identity.md', at: null, locked: true }]);
  add('Your goals', 'Ollie plans your days and thinks about these. Drop one and it stops.', goals.filter((x) => x.status !== 'dropped').map((x) => ({
    key: `goal:${x.id}`, text: `${x.title}${x.due ? ` (due ${x.due})` : ''}${x.notes ? ` · Note: ${short(x.notes, 160)}` : ''}`,
    source: x.seed ? 'Goals · seeded by Ollie' : 'Goals · you', at: x.updatedAt || null, edit: '#goal', forget: true })));
  add('About you', 'Settings that describe you and change what Ollie does.', Object.entries(SETTINGS).map(([k, d]) => ({
    key: `set:${k}`, title: d.title, text: `${d.title}: ${d.get(settings) || '(none)'}`, value: d.get(settings), source: d.source, at: null, edit: d.edit, forget: !!d.reset })));
  add('Promises', `${PROTECTED_NOTE} Mark them done or dropped on Coach.`, commitments.filter((c) => c.status === 'open').map((c) => ({
    key: `promise:${c.id}`, text: c.text, source: 'Coach · promises', at: c.createdAt || null, edit: '#coach', locked: true })));
  add('What you told Ollie in chat', 'Chat replies look back at these. Forget removes the message.', chats.filter((c) => c.role === 'user').slice(-40).reverse().map((c) => ({
    key: `chat:${c.id}`, text: short(c.text), source: c.project ? 'Chat · a project' : 'Chat', at: c.at || null, forget: true })));
  add('Ollie’s journal', 'Ollie reads its last 10 entries each time it thinks.', journal.filter((j) => ['thought', 'action'].includes(j.kind) && j.text).slice(-40).reverse().map((j) => ({
    key: `journal:${j.id}`, text: short(j.text), source: `Mind · ${j.kind}`, at: j.at || null, forget: true })));
  return g;
}

export function checkOwner(o = {}) {
  const t = (v) => String(v ?? '').trim();
  const owner = { name: t(o.name), github: t(o.github).replace(/^@/, ''), timezone: t(o.timezone) || OWNER_DEFAULTS.timezone };
  if (owner.name.length > 80) return { error: 'Keep the name under 80 characters.' };
  if (owner.github && !/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(owner.github)) return { error: 'That is not a GitHub login (letters, digits and single hyphens, up to 39).' };
  try { new Intl.DateTimeFormat('en', { timeZone: owner.timezone }); } catch { return { error: `Unknown timezone "${owner.timezone}". Use a name like Europe/London.` }; }
  return { owner };
}

// mind: () => the mind stream (forget a journal entry through it); goalSave: the mind's goal handler; ghLogin: async () => login or ''.
export function createKnows({ store, mind = () => null, goalSave, identity = () => '', ghLogin = async () => '' }) {
  const list = () => knowsList({ settings: store.getSettings(), goals: store.list('goals'), journal: store.list('journal'), chats: store.list('chats'),
    commitments: store.list('commitments'), identity: identity() });
  const find = (key) => list().flatMap((x) => x.items).find((i) => i.key === key);

  function forget(key) {
    const it = find(key);
    if (!it) return { error: 'That is no longer remembered.' };
    if (!it.forget) return { error: it.locked ? PROTECTED_NOTE : 'This one can be changed but not forgotten.' };
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    if (kind === 'chat') store.remove('chats', id);
    else if (kind === 'journal') { const m = mind(); if (m?.forget) m.forget(id); else store.remove('journal', id); }
    else if (kind === 'goal') goalSave({ id, status: 'dropped' });
    else if (kind === 'set') store.setSettings(SETTINGS[id].reset(store.getSettings()));
    return kind === 'set' ? `Back to the default: ${SETTINGS[id].title.toLowerCase()}.` : kind === 'goal' ? `Dropped: ${it.text}` : `Forgotten: ${short(it.text, 80)}`;
  }

  function edit(key, value) {
    const d = key?.startsWith('set:') && SETTINGS[key.slice(4)];
    if (!d || !['text', 'lines'].includes(d.edit)) return { error: 'That one is edited on its own page.' };
    const v = d.edit === 'lines' ? lines(value) : String(value ?? '').trim();
    const bad = d.check(v);
    if (bad) return { error: bad };
    store.setSettings(d.set(store.getSettings(), v));
    return `Saved: ${d.title.toLowerCase()}.`;
  }

  function ownerSave(o) {
    const r = checkOwner(o);
    if (r.error) return r;
    store.setSettings({ owner: r.owner });
    return 'Profile saved.';
  }

  // pc forget <words> lists matches with numbers; pc forget <n> forgets one of that list.
  let last = [];
  const command = {
    help: 'pc forget <words> - find what Ollie remembers about that\npc forget <n> - forget one of that list',
    run(verb, arg) {
      if (verb !== 'forget') return undefined;
      const a = String(arg || '').trim();
      if (!a) return 'Say what to look for: pc forget <words>. Or see everything on the hub page "What Ollie knows".';
      const n = /^\d{1,2}$/.test(a) ? Number(a) : 0;
      if (n && last.length) {
        const key = last[n - 1];
        if (!key) return `There is no ${n} on the last list.`;
        last[n - 1] = null;
        const r = forget(key);
        return typeof r === 'string' ? r : r.error;
      }
      const q = a.toLowerCase();
      const hits = list().flatMap((x) => x.items).filter((i) => i.forget && !i.key.startsWith('set:') && i.text.toLowerCase().includes(q) && !/^pc forget\b/i.test(i.text)).slice(0, 10);
      last = hits.map((i) => i.key);
      if (!hits.length) return `Nothing remembered matches "${short(a, 60)}".`;
      return `Found ${hits.length}:\n${hits.map((i, k) => `${k + 1}. [${i.source}] ${short(i.text, 100)}`).join('\n')}\nReply pc forget <n> to forget one.`;
    },
  };

  return {
    list, forget, edit, ownerSave, command,
    handlers: {
      getKnows: async () => {
        const o = store.getSettings().owner || {}, owner = { ...OWNER_DEFAULTS, ...o, timezone: o.timezone || OWNER_DEFAULTS.timezone };
        return { groups: list(), owner, ghLogin: owner.github ? '' : await ghLogin().catch(() => '') || '' };
      },
      knowsAction: (op, key, value) => (op === 'forget' ? forget(String(key)) : op === 'edit' ? edit(String(key), value) : { error: 'Unknown action.' }),
      ownerSave,
    },
  };
}
