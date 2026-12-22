// Claude Code PreToolUse hook. argv[2] = Ollie data dir. Fails closed: any error denies.
import { request } from 'node:http';
import { readCtx } from '../core/ctx.mjs';
import { checkToolCall } from '../core/guard.mjs';
import { config } from '../core/config.mjs';

const dataDir = process.argv[2] || process.env.OLLIE_DATA || config.paths.data;

function print(decision, reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } }));
}

// A card waits up to 12 h. Give up 120 s before that so we print deny before Claude kills the hook (timeout 43500 s).
const APPROVAL_TIMEOUT_MS = (12 * 3600 - 120) * 1000;

// Level, away and alwaysAllow live only in the core's memory: ctx.json on disk could be forged by an agent.
async function liveCtx(ctx) {
  const res = await fetch(`http://127.0.0.1:${ctx.port}/ctx`, { headers: { 'x-ollie-token': ctx.token }, signal: AbortSignal.timeout(5000) });
  const live = res.ok ? await res.json() : null;
  if (!['watch', 'assist', 'master'].includes(live?.level)) throw new Error('core gave no access level');
  return live;
}

export function postApproval(ctx, body, timeoutMs = APPROVAL_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = request({ host: '127.0.0.1', port: ctx.port, path: '/approval', method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), 'x-ollie-token': ctx.token } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => { try { resolve(res.statusCode === 200 && JSON.parse(text).allow === true); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.end(data);
  });
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw);
  const ctx = readCtx(dataDir);
  if (!ctx) return print('deny', 'Ollie core is not running');

  const live = await liveCtx(ctx).catch(() => null);
  if (!live) return print('deny', 'Ollie core is not running');

  // The job's limits come from this process's env (set by Ollie at launch), never from the core's answer.
  const { decision, reason, category } = checkToolCall(input, { ...live, maxLevel: process.env.OLLIE_MAX_LEVEL, onlyTools: process.env.OLLIE_ONLY_TOOLS });
  if (decision === 'deny') return print('deny', reason);
  // Plain allow: print nothing so Claude's own permission mode (auto) still decides.
  if (decision === 'allow') return;

  const allow = await postApproval(ctx, { tool_name: input.tool_name, tool_input: input.tool_input, category, reason, session_id: input.session_id });
  print(allow ? 'allow' : 'deny', allow ? 'Approved in Ollie' : 'Denied in Ollie');
}

if (import.meta.main) main().catch((e) => print('deny', `Ollie hook error: ${e.message}`));
