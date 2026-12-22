// The level-up stream around levels.mjs: the 'claims' store (the only thing it writes), "pc claim" / "pc level", and the
// hub's getLevels. Claims are permanent: nothing removes one, and the only edit is an automatic check raising "evidence" to
// "auto" (core/verify.mjs). Only the user makes a claim, never the mind.
import { dayKey } from './dayplan.mjs';
import { levelSummary, makeClaim, experimentLog, CLAIM_KINDS, MOTIVATION, motivationOn } from './levels.mjs';

// The stores levels.mjs reads (days.mjs uses it too, for Vitality).
export const levelInputs = (store) => ({ days: store.list('days'), backlog: store.list('backlog'), commitments: store.list('commitments'), focus: store.list('focus'),
  claims: store.list('claims'), goals: store.list('goals') });

// verify: (claim) => Promise<true | false | null> (verify.mjs with fetch and the owner bound); null turns checks off (tests, e2e).
export function createClaims({ store, now = Date.now, verify = null, log = () => {} }) {
  const quiet = () => store.getSettings().coach?.quietHours || [23, 7];
  const summary = () => levelSummary(levelInputs(store), { now: now(), quietHours: quiet() });

  function add({ kind, proof, title, goalId } = {}) {
    const c = makeClaim({ kind, proof, title, goalId: goalId && store.get('goals', goalId) ? goalId : null }, now());
    if (c.error) return c;
    const row = store.put('claims', c);
    check(row);
    return `Claimed: ${row.title} (${row.tier}).${row.verified === 'self' ? ' A note without a link or ID counts for XP, not Rank.' : ' It counts toward Rank.'}`;
  }

  // A failed check (network, rate limit) leaves the claim as it is for tomorrow's try; "no match" is remembered for today.
  async function check(c) {
    if (!verify || c.verified !== 'evidence') return;
    try {
      const ok = await verify(c);
      if (ok !== null) store.patch('claims', c.id, ok ? { verified: 'auto', checkedAt: now() } : { checkedAt: now() });
    } catch (e) { log(`claim check failed (${c.kind}): ${e.message}`); }
  }
  // Evidence claims not yet checked today, one at a time (GitHub allows 60 unauthenticated calls an hour).
  async function recheck() {
    for (const c of store.list('claims', (x) => x.verified === 'evidence' && !(x.checkedAt && dayKey(x.checkedAt) === dayKey(now())))) await check(c);
  }
  let timer = null;

  const command = {
    help: 'pc level - your Level, XP and Rank\npc claim <kind> <link or ID> [title] - claim an achievement (pc claim for the kinds)',
    run(verb, arg) {
      if (verb === 'level' && !arg) {
        const s = summary();
        return `Level ${s.level} (${s.into}/${s.need} XP to ${s.level + 1}), Rank ${s.rank.rank}. ${s.rank.next}.`;
      }
      if (verb !== 'claim') return undefined;
      const [kind, ...rest] = String(arg || '').trim().split(/\s+/);
      if (!kind) return `Kinds: ${Object.keys(CLAIM_KINDS).join(', ')}.\nExample: pc claim pr https://github.com/owner/repo/pull/1`;
      const r = add({ kind, proof: rest.join(' ') });
      return typeof r === 'string' ? r : r.error;
    },
  };

  const getLevels = () => {
    const st = store.getSettings();
    return { ...summary(), claims: store.list('claims').sort((a, b) => b.at - a.at), kinds: CLAIM_KINDS,
      motivation: MOTIVATION.map((m) => ({ ...m, on: motivationOn(st, m.key) })),
      log: experimentLog({ days: store.list('days'), nudges: store.list('nudges'), now: now() }) };
  };

  return {
    command, summary, add, check, recheck,
    start() { recheck(); timer = setInterval(recheck, 24 * 3600000); timer.unref?.(); },
    stop() { clearInterval(timer); },
    handlers: { getLevels, claimAdd: (c) => add(c) },
  };
}
