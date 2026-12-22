// JSON-on-disk store: one file per collection, atomic writes (tmp + rename).
// shortcut: whole-collection rewrite on each change; fine for one user's history, move to SQLite past ~10k rows.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { config } from './config.mjs';

const COLLS = ['missions', 'usage', 'tasks', 'cards', 'chats', 'alarms', 'mail',
  'journal', 'goals', // mind
  'commitments', 'focus', // coach
  'opportunities', 'outbox', // scout
  'wishes', 'upgrades', 'crashes', // upgrade
  'devices', // fleet
  'projects', // github
  'backlog', 'days', // dayplan
  'nudges', // nudge (counts for the experiment log)
  'claims', // levels
  'closeouts', // closeout (date and route only)
  'reviews', // Sunday review (date, route, and the owner's pick for next week)
];

// First-run values. The hub changes them later (settings.json in the data dir); install-level choices (features, models,
// folders, Microsoft app id, assistant name and hotkey) are read from config.mjs directly, never from settings.
// config.features.<x> is the hard switch (main.mjs never starts a stream that is off); <x>.enabled here is the hub's own toggle.
export const DEFAULT_SETTINGS = {
  level: 'master',
  tools: { screen: true, files: true, terminal: true, browser: true, whatsapp: true },
  blockApps: ['bank', '1password', 'bitwarden', 'keepass', 'inprivate', 'incognito', 'whatsapp', 'outlook'],
  alwaysAllow: [],
  defaultCwd: config.paths.projects,
  mail: { enabled: false, lastSeen: null },
  // One key per stream, each owned by that stream. Settings merge shallowly, so save as { coach: { ...s.coach, x } }.
  owner: { name: config.user.name, github: config.user.github, timezone: config.user.timezone },
  mind: { enabled: true, heartbeatMin: 15, awayHeartbeatMin: 60 },
  // coach (stopPhraseHash: sha256 of the normalised custom phrase; the built-in phrase in stop.mjs always works too)
  coach: { enabled: true, stopPhraseHash: null, stopUntil: 0, quietHours: config.coach.quietHours, ladderMin: [-120, 0, 30, 120, 240], focusMin: 60, dailyReportHour: 21,
    blockList: config.coach.blockList },
  scout: { enabled: true, jobsEveryH: 24, ideasEveryDays: 3, location: config.scout.location, queries: config.scout.queries, mailSend: false },
  upgrade: { enabled: true, researchEveryDays: 7, worktreeRoot: config.paths.worktrees, baselineTests: 0 },
  // fleet (role: 'hub' on this PC; followers pin hubKey, the hub's ed25519 public key)
  fleet: { enabled: false, role: 'hub', port: 47800, hubUrl: null, hubKey: null, deviceName: null },
  visuals: { trackCursor: config.pet.trackCursor },
  // Look: "pc look <question>" in the quick bar sends one screenshot of the active window to Claude (core/look.mjs)
  look: { enabled: true },
};

function load(file, fallback) {
  if (!existsSync(file)) return fallback;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

function save(file, data) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 1));
  renameSync(tmp, file);
}

export function createStore(dir) {
  mkdirSync(dir, { recursive: true });
  const ev = new EventEmitter();
  const data = {};
  for (const c of COLLS) data[c] = load(join(dir, `${c}.json`), []);
  const meta = load(join(dir, 'meta.json'), { counter: 0 });
  let settings = { ...DEFAULT_SETTINGS, ...load(join(dir, 'settings.json'), {}) };

  const check = (c) => { if (!COLLS.includes(c)) throw new Error(`unknown collection ${c}`); };
  const persist = (c) => save(join(dir, `${c}.json`), data[c]);

  return {
    list(c, pred) { check(c); return pred ? data[c].filter(pred) : [...data[c]]; },
    get(c, id) { check(c); return data[c].find((x) => x.id === id); },
    put(c, obj) {
      check(c);
      const item = { ...obj, id: obj.id || randomUUID() };
      const i = data[c].findIndex((x) => x.id === item.id);
      if (i >= 0) data[c][i] = item; else data[c].push(item);
      persist(c); ev.emit('change', { coll: c, item });
      return item;
    },
    patch(c, id, partial) {
      check(c);
      const i = data[c].findIndex((x) => x.id === id);
      if (i < 0) throw new Error(`${c} ${id} not found`);
      data[c][i] = { ...data[c][i], ...partial };
      persist(c); ev.emit('change', { coll: c, item: data[c][i] });
      return data[c][i];
    },
    // Delete one record for good (the owner's "Forget"). false when it was not there.
    remove(c, id) {
      check(c);
      const i = data[c].findIndex((x) => x.id === id);
      if (i < 0) return false;
      const [item] = data[c].splice(i, 1);
      persist(c); ev.emit('change', { coll: c, item, removed: true });
      return true;
    },
    // Keep only the newest max items (by insertion order): bounded logs such as the journal.
    trim(c, max) {
      check(c);
      if (data[c].length <= max) return;
      data[c] = data[c].slice(-max);
      persist(c);
    },
    nextNumber() { meta.counter += 1; save(join(dir, 'meta.json'), meta); return meta.counter; },
    getSettings() { return structuredClone(settings); },
    setSettings(partial) {
      settings = { ...settings, ...partial };
      save(join(dir, 'settings.json'), settings);
      ev.emit('change', { coll: 'settings', item: settings });
      return structuredClone(settings);
    },
    on: (e, cb) => ev.on(e, cb),
    off: (e, cb) => ev.off(e, cb),
  };
}
