// data/ctx.json: what the hook and MCP approval tool need to reach the core.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function writeCtx(dataDir, ctx) {
  mkdirSync(dataDir, { recursive: true });
  const f = join(dataDir, 'ctx.json');
  writeFileSync(`${f}.tmp`, JSON.stringify(ctx));
  renameSync(`${f}.tmp`, f);
}

export function readCtx(dataDir) {
  // Agents' hook/MCP processes get port+token from their launch env, which an agent's own shell cannot change.
  // The disk copy is only a fallback, because an agent could rewrite it to point at a fake approver.
  const { OLLIE_PORT, OLLIE_TOKEN } = process.env;
  if (OLLIE_PORT && OLLIE_TOKEN) return { port: Number(OLLIE_PORT), token: OLLIE_TOKEN };
  if (process.env.OLLIE_AGENT === '1') return null; // inside an agent, never trust the disk copy: fail closed
  try { return JSON.parse(readFileSync(join(dataDir, 'ctx.json'), 'utf8')); } catch { return null; }
}
