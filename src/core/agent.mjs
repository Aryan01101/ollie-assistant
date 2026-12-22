// Runs one `claude -p` agent as a child process and parses its stream-json output.
import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { config } from './config.mjs';

const LOCAL_CLAUDE = join(os.homedir(), '.local', 'bin', 'claude.exe');
const CLAUDE = config.models.claudePath || (existsSync(LOCAL_CLAUDE) ? LOCAL_CLAUDE : 'claude');
const BIN = fileURLToPath(new URL('../bin', import.meta.url));

export function activityFor(toolName, input = {}) {
  const shell = toolName === 'Bash' || toolName === 'PowerShell';
  if (shell || toolName === 'Edit' || toolName === 'Write') return 'coding';
  if (['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob'].includes(toolName)) return 'researching';
  return 'thinking';
}

const progressFor = (name, input = {}) =>
  `${name}: ${String(input.command ?? input.file_path ?? input.query ?? input.url ?? '').slice(0, 60)}`;

// claudePath may be an exe path or [exe, ...leadingArgs] (tests pass [node, fixture]).
// binDir: folder with ollie-trash (packaged app: outside app.asar). extraArgs: appended to argv (the planner disables tools).
export function runAgent({ prompt, cwd, sessionId, systemPrompt, settingsPath, mcpConfigPath, claudePath = CLAUDE, env = {}, binDir = BIN, extraArgs = [] }) {
  const [cmd, ...pre] = [claudePath].flat();
  const args = [...pre, '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto',
    '--settings', settingsPath, '--mcp-config', mcpConfigPath,
    '--permission-prompt-tool', 'mcp__ollie__approve', '--append-system-prompt', systemPrompt,
    ...(sessionId ? ['--resume', sessionId] : []), ...extraArgs];

  const childEnv = { ...process.env, ...env };
  const pathKey = Object.keys(childEnv).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  childEnv[pathKey] = `${binDir};${childEnv[pathKey] || ''}`;

  const ev = new EventEmitter();
  const child = spawn(cmd, args, { cwd, env: childEnv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {}); // child may exit before reading the prompt
  child.stdin.end(prompt);

  let sid = sessionId, final = null, stdout = '', stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });

  createInterface({ input: child.stdout }).on('line', (line) => {
    stdout = (stdout + line + '\n').slice(-4000);
    let o; try { o = JSON.parse(line); } catch { return; }
    // 'session' fires as soon as the id is known, so the engine can match hook approvals to this task.
    if (o.session_id && o.session_id !== sid) { sid = o.session_id; ev.emit('session', sid); }
    if (o.type === 'result') final = o;
    if (o.type !== 'assistant') return;
    for (const c of o.message?.content || []) {
      if (c.type === 'tool_use') ev.emit('activity', { activity: activityFor(c.name, c.input), progress: progressFor(c.name, c.input) });
      else if (c.type === 'text' && c.text) ev.emit('text', c.text);
    }
  });

  const done = new Promise((resolve) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return; settled = true;
      if (final) resolve({ sessionId: sid, result: final.result ?? '', isError: !!final.is_error, costUsd: final.total_cost_usd ?? 0,
        tokens: (final.usage?.input_tokens || 0) + (final.usage?.output_tokens || 0) });
      else resolve({ sessionId: sid, result: (err ? `${err.message}\n` : '') + (stderr || stdout).slice(-800), isError: true, costUsd: 0 });
    };
    child.on('error', finish);
    child.on('close', () => finish());
    // A grandchild can keep the pipes open after claude exits, so 'close' never comes: finish 2 s after 'exit'.
    child.on('exit', () => setTimeout(() => { finish(); child.stdout.destroy(); child.stderr.destroy(); }, 2000).unref());
  });

  return {
    pid: child.pid,
    stop: () => { if (child.pid) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); },
    on: (e, cb) => ev.on(e, cb),
    done,
  };
}
