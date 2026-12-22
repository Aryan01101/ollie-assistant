// PROTECTED CORE: the stop phrase pauses all enforcement (nags, blocking) for 2 h.
// It works even when coach.enabled is false, and nothing exported here can remove the built-in phrase.
import { createHash } from 'node:crypto';

export const BUILTIN_STOP = 'ollie stand down';
export const STAND_DOWN_MS = 2 * 3600000;
const SAVE_KEYS = ['enabled', 'quietHours', 'ladderMin', 'focusMin', 'dailyReportHour', 'blockList'];

export const normalise = (text) => String(text ?? '').normalize('NFKC').toLowerCase()
  .replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim();
const hash = (t) => createHash('sha256').update(t).digest('hex');

// Dashboard saves: an allowlist, so a save can never clear the custom phrase or end a stand-down.
export const safeCoachPatch = (partial) => Object.fromEntries(Object.entries(partial ?? {}).filter(([k]) => SAVE_KEYS.includes(k)));

export function createStop({ store, now = Date.now }) {
  const coach = () => store.getSettings().coach ?? {};
  const save = (p) => store.setSettings({ coach: { ...coach(), ...p } });
  const standDown = (ms = STAND_DOWN_MS) => {
    const until = now() + ms;
    save({ stopUntil: until });
    const d = new Date(until);
    return `Standing down until ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}. No nags, no blocking.`;
  };
  return {
    check(text) {
      const t = normalise(text);
      const h = coach().stopPhraseHash;
      // Chat text may still carry the "pc " prefix that runCommand strips.
      const hit = [t, t.replace(/^pc /, '')].some((c) => c && (c === BUILTIN_STOP || (h && hash(c) === h)));
      return hit ? standDown() : '';
    },
    active: () => now() < (coach().stopUntil || 0),
    standDown,
    setPhrase(text) {
      const t = normalise(text);
      if (t.split(' ').filter(Boolean).length < 3) return false;
      save({ stopPhraseHash: hash(t) }); // only the hash is stored
      return true;
    },
  };
}
