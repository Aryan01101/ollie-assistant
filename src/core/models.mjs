// Model routing: which model runs which piece of work, and a log of every pick.
import { config } from './config.mjs';

// Claude jobs get `--model <alias>` (the claude CLI resolves haiku/sonnet/opus to the latest of each); local calls stay on Ollama.
export const TIERS = Object.freeze({
  fast: { id: 'haiku', label: 'Claude Haiku', use: 'quick extraction, lookups, short reads' },
  smart: { id: 'sonnet', label: 'Claude Sonnet', use: 'planning, web research, judging, writing' },
  best: { id: 'opus', label: 'Claude Opus', use: 'code changes and long structured work' },
});
export const LOCAL = Object.freeze({ ...config.models.local });

const EXTRACT = /\b(extract|read|copy|list|open|get the text|fetch|look ?up|find (the )?file|check (which|what))\b/i;
const HEAVY_WRITE = /\b(essay|report|proposal|long document)\b/i;

// First rule that matches wins. task: { kind, title, prompt }, mission: { source }.
const RULES = [
  [(t, m) => t.role === 'plan', 'smart', 'splitting a mission into tasks'],
  [(t, m) => m?.source === 'upgrade' && /research/i.test(t.title || ''), 'smart', 'researching upgrade ideas'],
  [(t, m) => m?.source === 'upgrade', 'best', 'changing Ollie\'s own code'],
  [(t, m) => m?.source === 'idea', 'smart', 'judging an idea on the scorecard'],
  [(t, m) => m?.source === 'scout', 'smart', 'web search for opportunities and ideas'],
  [(t) => t.kind === 'code', 'best', 'code edits need the strongest model'],
  [(t) => HEAVY_WRITE.test(`${t.title} ${t.prompt || ''}`.slice(0, 2000)), 'best', 'long structured writing'],
  [(t) => ['research', 'write', 'render'].includes(t.kind), 'smart', 'a research, writing or render task'],
  [(t) => EXTRACT.test(t.title || ''), 'fast', 'a quick extraction or lookup'],
  [() => true, 'smart', 'general task'],
];

export function pickModel(task = {}, mission = null, overrides = {}) {
  for (const [test, tier, why] of RULES) {
    if (!test(task, mission)) continue;
    const t = TIERS[overrides[tier] && TIERS[overrides[tier]] ? overrides[tier] : tier];
    return { id: t.id, tier, label: t.label, why };
  }
}

// In-memory ring of recent picks (Claude and local), shown on the hub's System page; each also goes to ollie.log.
export function createModelLog({ log = () => {}, now = Date.now, max = 200 } = {}) {
  const ring = [];
  const record = ({ model, label = model, where = 'claude', why = '', what = '' }) => {
    const e = { at: now(), model, label, where, why, what: String(what).slice(0, 80) };
    ring.push(e); if (ring.length > max) ring.shift();
    log(`model: ${label} (${model}, ${where}) for ${e.what || '-'}: ${why}`);
    return e;
  };
  const recent = (n = 30) => ring.slice(-n).reverse();
  const counts = () => ring.reduce((a, e) => ((a[e.label] = (a[e.label] || 0) + 1), a), {});
  return { record, recent, counts };
}
