// Planner: one claude run that splits a mission into tasks. Never throws; bad output becomes one task.
const KINDS = ['research', 'code', 'render', 'write', 'other'];

const PLANNER_SYSTEM = 'You are the Ollie planner. You only plan; you do not do the work. Reply with only a JSON block, no prose.';

function plannerPrompt(text, cwd) {
  return `Split this request into tasks for separate worker agents.
Request: ${text}
Default folder: ${cwd}

Reply with ONLY this JSON, nothing else:
{"tasks":[{"key":"t1","title":"short title","kind":"research|code|render|write|other","gpu":false,"deps":[],"cwd":"${cwd.replace(/\\/g, '\\\\')}"}]}
- A simple request is one task.
- deps lists keys of tasks that must finish first.
- gpu is true only for image, video, audio or local-model work.`;
}

export function parsePlan(out) {
  const s = String(out ?? '');
  const fences = [...s.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)];
  const raw = fences.length ? fences.at(-1)[1] : s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1);
  try { return JSON.parse(raw).tasks; } catch { return null; }
}

// The planner gets no tools (--tools "") and no user MCP servers, so it can only answer.
export const PLANNER_ARGS = ['--tools', '', '--strict-mcp-config'];

export async function planMission(text, { runAgent, cwd, agentFiles, timeoutMs = 5 * 60000 }) {
  const fallback = [{ key: 't1', title: text.slice(0, 80), kind: 'other', gpu: false, deps: [], cwd }];
  let tasks, timer;
  try {
    const h = runAgent({ prompt: plannerPrompt(text, cwd), cwd, systemPrompt: PLANNER_SYSTEM, ...agentFiles, extraArgs: PLANNER_ARGS });
    const late = new Promise((_, rej) => { timer = setTimeout(() => { h.stop(); rej(new Error('planner timed out')); }, timeoutMs); });
    const { result } = await Promise.race([h.done, late]);
    tasks = parsePlan(result);
  } catch { return fallback; } finally { clearTimeout(timer); }
  if (!Array.isArray(tasks)) return fallback;
  tasks = tasks.filter((t) => t && typeof t.title === 'string' && t.title.trim());
  if (!tasks.length) return fallback;
  const keys = tasks.map((t, i) => (typeof t.key === 'string' && t.key ? t.key : `t${i + 1}`));
  return tasks.map((t, i) => ({
    key: keys[i],
    title: t.title.slice(0, 200),
    kind: KINDS.includes(t.kind) ? t.kind : 'other',
    gpu: t.gpu === true,
    deps: (Array.isArray(t.deps) ? t.deps : []).filter((d) => keys.includes(d) && d !== keys[i]),
    cwd: typeof t.cwd === 'string' && t.cwd ? t.cwd : cwd,
  }));
}
