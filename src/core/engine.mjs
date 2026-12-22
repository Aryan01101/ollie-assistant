// Mission engine: plans missions, schedules tasks as separate claude agents, holds approval cards.
import { randomUUID } from 'node:crypto';
import { config } from './config.mjs';

// Just under the hook's own 12 h timeout, so Ollie answers before Claude gives up on the hook.
const APPROVAL_TIMEOUT_MS = 12 * 3600 * 1000 - 60000;
// <protected always-ok>
// Only these may be remembered with 'Always'; anything else asks every time (v2: 'upgrade' and 'core' must never join).
export const ALWAYS_OK = ['install', 'send', 'publish', 'payment', 'credentials'];
// </protected always-ok>
const RESTART_PROMPT = 'Ollie restarted. Continue this task from where you left off.';
const LIVE = ['working', 'needs_you'];

export const WORKER_SYSTEM = [
  `You are a worker agent for ${config.assistant.name}, driven from the desktop, the phone or chat apps.`,
  'To delete anything, use `ollie-trash <path>` (moves it to the Recycle Bin); permanent deletes are blocked.',
  'Never elevate (no runas, sudo, gsudo or -Verb RunAs).',
  'Your final message is short and plain, and gives full paths of every output file.',
].join('\n');

// pickModel(task, mission) -> { id, label, why } | null: which model runs the task (core/models.mjs); onModel logs each pick.
// background: mission sources that "continue"/"more" must never resume (their jobs run with their own tools and limits).
export function createEngine({ store, runAgent, planMission, agentFiles = {}, notify = () => {}, maxParallel = 5, pickModel = () => null, onModel = () => {}, background = [] }) {
  const handles = new Map(); // taskId → runAgent handle
  const pending = new Map(); // cardId → {resolve, timer}
  const now = () => Date.now();
  let paused = false, planning = 0;
  const tasksOf = (missionId) => store.list('tasks', (t) => t.missionId === missionId).sort((a, b) => a.n - b.n);

  function newTask(missionId, t) {
    return store.put('tasks', { id: t.id || randomUUID(), n: store.nextNumber(), missionId, title: t.title, kind: t.kind || 'other',
      gpu: !!t.gpu, deps: t.deps || [], cwd: t.cwd, status: t.status || 'planned', activity: 'thinking', progress: '',
      sessionId: t.sessionId || null, prompt: t.prompt || null, extraArgs: t.extraArgs || [], limits: t.limits || null, result: null, costUsd: 0, tokens: 0, startedAt: null, endedAt: null, resumed: false });
  }

  function taskPrompt(task) {
    if (task.prompt) return task.prompt;
    const m = store.get('missions', task.missionId);
    const before = task.deps.map((d) => store.get('tasks', d)).map((d) => `• ${d.title}: ${String(d.result).slice(0, 1500)}`);
    return `Mission: ${m.text}\n\nYour task (#${task.n}): ${task.title}` + (before.length ? `\n\nResults of earlier tasks:\n${before.join('\n')}` : '');
  }

  // A job that names --model in its own args keeps it; otherwise the router picks, and the pick is stored on the task.
  function modelArgs(task) {
    const args = task.extraArgs || [];
    if (args.includes('--model')) { const model = args[args.indexOf('--model') + 1]; try { onModel({ model, label: model, why: 'chosen by the job', what: task.title }); } catch {} return { args, model }; }
    let pick = null;
    try { pick = pickModel(task, store.get('missions', task.missionId)); } catch {}
    if (!pick?.id) return { args, model: null };
    try { onModel({ model: pick.id, label: pick.label, why: pick.why, what: task.title }); } catch {}
    return { args: [...args, '--model', pick.id], model: pick.id, why: pick.why };
  }

  function start(task, prompt = taskPrompt(task)) {
    const { args: runArgs, model, why: modelWhy = '' } = modelArgs(task);
    store.patch('tasks', task.id, { status: 'working', startedAt: now(), endedAt: null, activity: 'thinking', progress: '', model, modelWhy });
    // <protected job-limits>
    // A job's limits ride in its launch env, which the agent can't change; the hook applies them, and they only ever lower.
    const lim = task.limits;
    const env = { ...agentFiles.env, ...(lim?.level && { OLLIE_MAX_LEVEL: lim.level }), ...(lim?.tools && { OLLIE_ONLY_TOOLS: lim.tools.join(',') }) };
    const h = runAgent({ prompt, cwd: task.cwd, sessionId: task.sessionId || undefined, systemPrompt: WORKER_SYSTEM, ...agentFiles, env, extraArgs: runArgs });
    // </protected job-limits>
    handles.set(task.id, h);
    h.on('activity', ({ activity, progress }) => {
      if (LIVE.includes(store.get('tasks', task.id).status)) store.patch('tasks', task.id, { activity, progress });
    });
    // shortcut: approvals match tasks by session id; runAgent must emit 'session' as soon as init arrives.
    h.on('session', (sessionId) => store.patch('tasks', task.id, { sessionId }));
    h.done.catch((e) => ({ isError: true, result: String(e?.message || e) })).then((r) => {
      handles.delete(task.id);
      const cur = store.get('tasks', task.id);
      const status = cur.status === 'stopped' ? 'stopped' : r.isError ? 'failed' : 'done';
      store.patch('tasks', task.id, { status, result: r.result ?? '', costUsd: (cur.costUsd || 0) + (r.costUsd || 0), tokens: (cur.tokens || 0) + (r.tokens || 0),
        sessionId: r.sessionId || cur.sessionId, endedAt: now() });
      denyCardsOf(task.id);
      schedule();
    });
  }

  function schedule() {
    const all = store.list('tasks');
    const byId = new Map(all.map((t) => [t.id, t]));
    // Cascade dep failures until stable.
    for (let changed = true; changed;) {
      changed = false;
      for (const t of all) {
        if (t.status !== 'planned') continue;
        const bad = t.deps.map((d) => byId.get(d)?.status ?? 'failed').find((s) => s === 'failed' || s === 'stopped');
        if (bad) { Object.assign(t, store.patch('tasks', t.id, { status: bad, result: 'dependency failed', endedAt: now() })); changed = true; }
      }
    }
    const live = all.filter((t) => LIVE.includes(t.status));
    let gpu = live.some((t) => t.gpu);
    let slots = maxParallel - live.length;
    const planned = all.filter((t) => t.status === 'planned').sort((a, b) => a.n - b.n);
    for (const t of planned) {
      if (slots <= 0 || paused) break;
      if (!t.deps.every((d) => byId.get(d)?.status === 'done') || (t.gpu && gpu)) continue;
      slots--; if (t.gpu) gpu = true;
      start(t);
    }
    // Nothing running and nothing startable: leftovers wait on a cycle.
    if (!handles.size && !paused) for (const t of store.list('tasks', (x) => x.status === 'planned')) {
      store.patch('tasks', t.id, { status: 'failed', result: 'dependency cycle', endedAt: now() });
    }
    for (const m of store.list('missions', (x) => x.status === 'running')) finishIfDone(m);
  }

  function finishIfDone(m) {
    const ts = tasksOf(m.id);
    if (ts.some((t) => t.status === 'planned' || LIVE.includes(t.status))) return;
    const status = ts.some((t) => t.status === 'failed') ? 'failed' : ts.some((t) => t.status === 'stopped') ? 'stopped' : 'done';
    const summary = ts.map((t) => `• ${t.title}: ${String(t.result ?? '').slice(0, 300)}`).join('\n');
    const mission = store.patch('missions', m.id, { status, summary, endedAt: now() });
    if (!m.ephemeral) store.put('chats', { role: 'ollie', text: summary, at: now(), missionId: m.id });
    try { notify(summary, mission); } catch {}
  }

  async function plan(missionId, text, cwd) {
    let tasks;
    planning++;
    let planRun = runAgent;
    try {
      const pick = pickModel({ role: 'plan', title: text.slice(0, 80) }, store.get('missions', missionId));
      if (pick?.id) {
        onModel({ model: pick.id, label: pick.label, why: pick.why, what: `plan: ${text.slice(0, 60)}` });
        planRun = (o) => runAgent({ ...o, extraArgs: [...(o.extraArgs || []), '--model', pick.id] });
      }
    } catch {}
    try { tasks = await planMission(text, { runAgent: planRun, cwd, agentFiles }); } catch {}
    planning--;
    if (!Array.isArray(tasks) || !tasks.length) tasks = [{ key: 't1', title: text.slice(0, 80), kind: 'other', gpu: false, deps: [], cwd }];
    const ids = Object.fromEntries(tasks.map((t) => [t.key, randomUUID()]));
    for (const t of tasks) newTask(missionId, { ...t, id: ids[t.key], cwd: t.cwd || cwd, deps: (t.deps || []).map((d) => ids[d]).filter(Boolean) });
    store.patch('missions', missionId, { status: 'running' });
    schedule();
  }

  function denyCardsOf(taskId) {
    for (const c of store.list('cards', (c) => c.taskId === taskId && c.status === 'pending')) answerCard(c.id, false);
  }

  function stopTask(t) {
    if (!t || !(t.status === 'planned' || LIVE.includes(t.status))) return;
    store.patch('tasks', t.id, { status: 'stopped', endedAt: now() });
    denyCardsOf(t.id);
    handles.get(t.id)?.stop();
  }

  function answerCard(cardId, allow, always = false) {
    const card = store.get('cards', cardId);
    if (!card || card.status !== 'pending') return false;
    const p = pending.get(cardId);
    pending.delete(cardId);
    if (p) clearTimeout(p.timer);
    store.patch('cards', cardId, { status: allow ? 'allowed' : 'denied' });
    if (allow && always && ALWAYS_OK.includes(card.category)) {
      const s = store.getSettings();
      if (!s.alwaysAllow.includes(card.category)) store.setSettings({ alwaysAllow: [...s.alwaysAllow, card.category] });
    }
    const t = card.taskId && store.get('tasks', card.taskId);
    if (t?.status === 'needs_you' && !store.list('cards', (c) => c.taskId === t.id && c.status === 'pending').length) {
      store.patch('tasks', t.id, { status: 'working' });
    }
    p?.resolve(!!allow);
    return true;
  }

  const lastMission = () => store.list('missions', (m) => !background.includes(m.source)).sort((a, b) => a.createdAt - b.createdAt).at(-1);

  return {
    on: (e, cb) => store.on(e, cb),

    submit(text, source) {
      const cwd = store.getSettings().defaultCwd;
      const m = store.put('missions', { text, source, status: 'planning', createdAt: now(), summary: '' });
      plan(m.id, text, cwd);
      return m.id;
    },

    // Background job for mind/scout/upgrade: one task with a fixed prompt, no planner. extraArgs and limits stay on the task so a resume keeps them.
    // limits: { level: 'watch'|'assist', tools: ['WebSearch', 'mcp__x__*'] } - a lower level and a tool allowlist for this job only.
    // ephemeral: no chats row when it finishes (the caller reads the task's result and clears it).
    runJob(prompt, source, { title = prompt.slice(0, 80), cwd = store.getSettings().defaultCwd, gpu = false, extraArgs = [], limits = null, ephemeral = false } = {}) {
      const m = store.put('missions', { text: title, source, status: 'running', createdAt: now(), summary: '', ...(ephemeral && { ephemeral }) });
      newTask(m.id, { title, cwd, gpu, prompt, extraArgs, limits });
      schedule();
      return m.id;
    },

    continueLast(text) {
      const m = lastMission();
      if (!m) return this.submit(text, 'chat');
      const last = tasksOf(m.id).filter((t) => t.sessionId).at(-1);
      // The resumed session keeps the job's own tool args and limits, never more than it had.
      newTask(m.id, { title: text.slice(0, 80), cwd: last?.cwd || store.getSettings().defaultCwd, sessionId: last?.sessionId, prompt: text, extraArgs: last?.extraArgs, limits: last?.limits });
      store.patch('missions', m.id, { status: 'running' });
      schedule();
      return m.id;
    },

    resumeSession(sessionId, cwd, title) {
      const m = store.put('missions', { text: title, source: 'chat', status: 'done', createdAt: now(), summary: '' });
      newTask(m.id, { title, cwd, sessionId, status: 'done' });
      return m.id;
    },

    stop(which) {
      if (which === 'all') store.list('tasks').forEach(stopTask);
      else stopTask(store.get('tasks', which));
      schedule();
    },

    stopByNumber(n) {
      const t = store.list('tasks', (x) => x.n === n)[0];
      if (!t) return false;
      this.stop(t.id);
      return true;
    },

    retry(taskId) {
      const t = store.get('tasks', taskId);
      if (!t || !['failed', 'stopped'].includes(t.status)) return false;
      store.patch('tasks', t.id, { status: 'planned', result: null, sessionId: null, resumed: false });
      // Dependants that failed only because of this task get another go; the cascade re-fails any still blocked.
      for (const d of tasksOf(t.missionId)) if (d.result === 'dependency failed') store.patch('tasks', d.id, { status: 'planned', result: null });
      store.patch('missions', t.missionId, { status: 'running' });
      schedule();
      return true;
    },

    requestApproval({ sessionId, tool_name, tool_input, category, reason }, { onCard } = {}) {
      if (category && ALWAYS_OK.includes(category) && store.getSettings().alwaysAllow.includes(category)) return Promise.resolve(true);
      // The MCP permission tool sends no session id: then the card belongs to the only live task, if there is exactly one
      // and no planner (also an agent) could be the asker.
      const live = store.list('tasks', (t) => LIVE.includes(t.status));
      const task = sessionId ? live.find((t) => t.sessionId === sessionId) : live.length === 1 && !planning ? live[0] : undefined;
      const detail = tool_input?.command || tool_input?.file_path || tool_input?.url || '';
      const card = store.put('cards', { n: store.nextNumber(), taskId: task?.id || null, category, tool: tool_name,
        summary: reason || `${tool_name}: ${String(detail).slice(0, 120)}`, status: 'pending', createdAt: now() });
      if (task) store.patch('tasks', task.id, { status: 'needs_you' });
      const out = new Promise((resolve) => {
        const timer = setTimeout(() => answerCard(card.id, false), APPROVAL_TIMEOUT_MS);
        pending.set(card.id, { resolve, timer });
      });
      onCard?.(card.id);
      return out;
    },

    answerCard,

    answerCardByNumber(n, allow) {
      const c = store.list('cards', (x) => x.n === n)[0];
      return c ? answerCard(c.id, allow) : false;
    },

    statusText() {
      const ts = store.list('tasks', (t) => t.status === 'planned' || LIVE.includes(t.status)).sort((a, b) => a.n - b.n);
      const cards = store.list('cards', (c) => c.status === 'pending');
      if (!ts.length && !cards.length) return paused ? 'Paused. Nothing running.' : 'Idle. Nothing running.';
      return [
        ...(paused ? ['Paused: no new tasks start until resumed.'] : []),
        ...ts.map((t) => `#${t.n} ${t.title} [${t.status}]${t.progress ? ` ${t.progress}` : ''}`),
        ...cards.map((c) => `Card ${c.n} needs you: ${c.summary} (pc allow ${c.n} / pc deny ${c.n})`),
      ].join('\n');
    },

    pause() { paused = true; },
    resume() { paused = false; schedule(); },
    isPaused: () => paused,

    gpuBusy: () => store.list('tasks', (t) => t.gpu && LIVE.includes(t.status)).length > 0,

    usageToday() {
      const day = new Date(); day.setHours(0, 0, 0, 0);
      const ts = store.list('tasks', (t) => t.endedAt && t.endedAt >= day.getTime());
      return { costUsd: ts.reduce((s, t) => s + (t.costUsd || 0), 0), tokens: ts.reduce((s, t) => s + (t.tokens || 0), 0), tasks: ts.length };
    },

    recover() {
      for (const m of store.list('missions', (x) => x.status === 'planning')) {
        store.patch('missions', m.id, { status: 'failed', summary: 'Ollie restarted while planning. Send it again.' });
      }
      for (const c of store.list('cards', (x) => x.status === 'pending')) store.patch('cards', c.id, { status: 'denied' });
      for (const t of store.list('tasks', (x) => LIVE.includes(x.status))) {
        if (t.sessionId && !t.resumed) start(store.patch('tasks', t.id, { resumed: true }), RESTART_PROMPT);
        else store.patch('tasks', t.id, { status: 'failed', result: 'Ollie restarted and the task could not be resumed.', endedAt: now() });
      }
      schedule();
    },
  };
}
