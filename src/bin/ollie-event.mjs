// Claude Code Stop hook: tell Ollie a session turn finished. argv[2] = Ollie data dir.
// Always exits 0 within 2 s: a broken or closed Ollie must never block or fail a session.
import { readCtx } from '../core/ctx.mjs';
import { config } from '../core/config.mjs';

const dataDir = process.argv[2] || process.env.OLLIE_DATA || config.paths.data;
setTimeout(() => process.exit(0), 2000).unref();

try {
  if (process.env.OLLIE_AGENT !== '1') { // Ollie's own agents are reported as missions
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    const { session_id, cwd, transcript_path } = JSON.parse(raw);
    const ctx = readCtx(dataDir);
    if (ctx) {
      await fetch(`http://127.0.0.1:${ctx.port}/event`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-ollie-token': ctx.token },
        body: JSON.stringify({ session_id, cwd, transcript_path }), signal: AbortSignal.timeout(1500),
      });
    }
  }
} catch { /* Ollie not running or bad input: stay silent */ }
process.exit(0);
