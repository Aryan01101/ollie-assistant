// Resource yield: when a heavy app or a game runs or RAM/GPU is short, Ollie stops using local models
// so the other work gets the memory. Missions and approvals keep running (they use Claude, not the local GPU).
// The caller feeds it facts every poll and acts on the transitions. Lists and limits come from config.yield.
import { config } from './config.mjs';

export const HEAVY_APPS = Object.freeze([...config.yield.heavyApps]);
export const MIN_FREE_GB = config.yield.minFreeGb; // heavy apps need free RAM to start; keep a margin
export const RESUME_AFTER_MS = config.yield.resumeAfterMin * 60000; // conditions must stay clear this long before local models come back

const LAUNCHER = /launcher|clientservices|^steam(webhelper)?\.exe$|crashhandler|helper/i;
const base = (n) => String(n || '').split(/[\\/]/).pop().toLowerCase();

// Why Ollie should yield right now, or '' if it need not.
// procs: [{name, path}]; games: block-list entries (exe names or path fragments); freeGb: RAM free excluding Ollie's own models.
// heavy: exe names that always trigger a yield (default config.yield.heavyApps).
export function yieldReason({ procs = [], games = [], heavy: heavyApps = HEAVY_APPS, freeGb = Infinity, gpuBusyByOthers = false } = {}) {
  const heavy = new Set(heavyApps.map((a) => a.toLowerCase()));
  const names = new Set(games.filter((g) => !/[\\/]/.test(g)).map((g) => g.toLowerCase()));
  const frags = games.filter((g) => /[\\/]/.test(g)).map((g) => g.toLowerCase().replace(/\//g, '\\'));
  for (const p of procs) {
    const n = base(p.name), path = String(p.path || '').toLowerCase();
    if (heavy.has(n)) return `${p.name} is running`;
    if (LAUNCHER.test(n)) continue; // launchers idle in the tray all day; only a running game needs the resources
    if (names.has(n) || frags.some((f) => path.includes(f))) return `a game is running (${p.name})`;
  }
  if (freeGb < MIN_FREE_GB) return `only ${freeGb.toFixed(1)} GB RAM free`;
  if (gpuBusyByOthers) return 'the GPU is busy with another app';
  return '';
}

// Hysteresis: yield at once, resume only after RESUME_AFTER_MS of clear readings.
export function createYield({ now = Date.now } = {}) {
  let state = { on: false, reason: '', since: 0 }, clearSince = 0;
  return {
    get: () => state,
    // Returns 'start', 'end' or '' (no change).
    update(reason) {
      const t = now();
      if (reason) {
        clearSince = 0;
        if (!state.on) { state = { on: true, reason, since: t }; return 'start'; }
        state = { ...state, reason };
        return '';
      }
      if (!state.on) return '';
      if (!clearSince) clearSince = t;
      if (t - clearSince < RESUME_AFTER_MS) return '';
      state = { on: false, reason: '', since: t }; clearSince = 0;
      return 'end';
    },
  };
}
