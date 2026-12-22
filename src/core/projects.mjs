// Projects: a read-only scan of the user's project folders and Claude Code sessions, plus per-project chat knowledge.
// Never writes inside a scanned folder. Reads at most HEAD+TAIL bytes of each transcript, so 500 MB of sessions stays cheap.
import { readdir, readFile, stat, open } from 'node:fs/promises';
import { join, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import { config } from './config.mjs';

const HOME = homedir();
export const DEFAULT_ROOTS = [
  { path: config.paths.projects, children: true, name: 'Missions' }, // its own name when a session runs in the folder itself
  { path: join(HOME, 'Projects'), children: true },
  // config.json folders.projectRoots: "D:\\code" or { path, children }; children: false = one project whose subfolders are work batches
  ...config.folders.projectRoots.map((r) => (typeof r === 'string' ? { path: r, children: true } : r)).filter((r) => typeof r?.path === 'string'),
];
const SKIP = /^(?:[._].*|node_modules|ollie-wt|venv|\.venv|wt|scripts|tests)$/i;
const ART = { md: 'docs', pdf: 'docs', docx: 'docs', txt: 'docs', html: 'pages', png: 'images', jpg: 'images', jpeg: 'images', svg: 'images', psd: 'images',
  xlsx: 'data', csv: 'data', pptx: 'decks', mp4: 'media', wav: 'media', mp3: 'media', zip: 'bundles' };
const ART_DIRS = ['docs', 'design', 'mockups', 'reports', 'output', 'out', 'specs'];
const HEAD = 64 * 1024, TAIL = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const keyOf = (p) => resolve(p).replace(/[\\/]+$/, '').toLowerCase();
const unjson = (s) => { try { return JSON.parse(`"${s}"`); } catch { return s; } };
const isDir = async (p) => (await stat(p).catch(() => null))?.isDirectory() ?? false;

// git@github.com:a/b.git, https://github.com/a/b(.git), ssh://git@github.com/a/b -> https://github.com/a/b. Anything else: null.
export function githubUrl(remote) {
  const m = /^(?:https:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(remote || '').trim());
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

// Reads .git/config and HEAD directly (no git process). A worktree's .git is a file; those have no remote here.
async function gitInfo(dir) {
  const cfg = await readFile(join(dir, '.git', 'config'), 'utf8').catch(() => null);
  if (cfg == null) return null;
  const origin = /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(cfg)?.[1] || null;
  const head = await readFile(join(dir, '.git', 'HEAD'), 'utf8').catch(() => '');
  return { remote: origin, github: githubUrl(origin), branch: /ref: refs\/heads\/(.+)/.exec(head)?.[1]?.trim() || null };
}

async function artifacts(dir) {
  const out = [];
  const take = async (d, rel) => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (!e.isFile()) continue;
      const kind = ART[e.name.split('.').pop().toLowerCase()];
      if (!kind || /^package(-lock)?\.json$/.test(e.name)) continue;
      const s = await stat(join(d, e.name)).catch(() => null);
      if (s) out.push({ name: rel ? `${rel}\\${e.name}` : e.name, path: join(d, e.name), kind, at: s.mtimeMs });
    }
  };
  await take(dir, '');
  for (const sub of ART_DIRS) if (await isDir(join(dir, sub))) await take(join(dir, sub), sub);
  return out.sort((a, b) => b.at - a.at).slice(0, 40); // shortcut: two levels, 40 newest; a full index would cost RAM other apps need
}

// Head and tail of a transcript: cwd and first prompt sit at the top, the AI title is appended near the end.
async function sample(file, size) {
  const fh = await open(file, 'r');
  try {
    const read = async (pos, len) => { const b = Buffer.alloc(len); const { bytesRead } = await fh.read(b, 0, len, pos); return b.toString('utf8', 0, bytesRead); };
    return size <= HEAD + TAIL ? await read(0, size) : `${await read(0, HEAD)}\n${await read(size - TAIL, TAIL)}`;
  } finally { await fh.close(); }
}

// Project whose path holds p (longest wins), else the one whose path the text names most often (>= 3 times).
function placeOf(p, text, projects) {
  const k = p ? keyOf(p) : '';
  let best = null;
  for (const pr of projects) if (k && (k === pr.key || k.startsWith(`${pr.key}\\`)) && (!best || pr.key.length > best.key.length)) best = pr;
  if (best && !best.loose) return best;
  const low = text.toLowerCase().replace(/\\\\/g, '\\');
  let top = null, topN = 2;
  for (const pr of projects) {
    if (pr.loose) continue;
    let n = 0, i = -1;
    while ((i = low.indexOf(pr.key, i + 1)) >= 0 && n < 50) n++;
    if (n > topN) { top = pr; topN = n; }
  }
  return top || best;
}

export async function scanProjects({ roots = DEFAULT_ROOTS, claudeDir = join(HOME, '.claude', 'projects'), now = Date.now() } = {}) {
  const rootKeys = new Set(roots.map((r) => keyOf(r.path)));
  const projects = [];
  const add = async (dir, loose = false) => {
    const key = keyOf(dir);
    if (projects.some((p) => p.key === key)) return projects.find((p) => p.key === key);
    const name = key === keyOf(HOME) ? 'Home folder' : roots.find((r) => keyOf(r.path) === key)?.name || basename(dir) || dir;
    const p = { id: key, key, name, path: dir, loose, git: await gitInfo(dir), artifacts: [], sessions: [], lastAt: 0 };
    projects.push(p);
    return p;
  };
  for (const r of roots) {
    if (!(await isDir(r.path))) continue;
    if (!r.children) { await add(r.path); continue; }
    for (const e of await readdir(r.path, { withFileTypes: true }).catch(() => [])) {
      const full = join(r.path, e.name);
      if (e.isDirectory() && !SKIP.test(e.name) && !rootKeys.has(keyOf(full))) await add(full);
    }
  }

  // Claude Code sessions and memory notes, each placed in a project.
  const knowledge = [];
  for (const d of await readdir(claudeDir, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const dir = join(claudeDir, d.name);
    let dirCwd = null;
    for (const f of await readdir(dir).catch(() => [])) {
      if (!f.endsWith('.jsonl') || !UUID.test(f.slice(0, -6))) continue;
      const file = join(dir, f), s = await stat(file).catch(() => null);
      if (!s || s.size < 2048) continue; // title-only stubs
      const txt = await sample(file, s.size).catch(() => '');
      const cwdRaw = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(txt)?.[1];
      if (!cwdRaw) continue;
      const cwd = unjson(cwdRaw);
      dirCwd ??= cwd;
      const titles = [...txt.matchAll(/"(?:customTitle|aiTitle)":"((?:[^"\\]|\\.)*)"/g)];
      const first = /"type":"user","message":\{"role":"user","content":"((?:[^"\\]|\\.)*)"/.exec(txt)?.[1];
      let pr = placeOf(cwd, txt, projects);
      if (!pr && await isDir(cwd)) pr = await add(cwd, true);
      if (!pr) continue;
      pr.sessions.push({ id: f.slice(0, -6), cwd, title: unjson(titles.at(-1)?.[1] || first || '(untitled)').replace(/\s+/g, ' ').slice(0, 90), at: s.mtimeMs, size: s.size });
    }
    const mem = join(dir, 'memory');
    for (const f of await readdir(mem).catch(() => [])) {
      if (!f.endsWith('.md') || f === 'MEMORY.md') continue;
      const text = (await readFile(join(mem, f), 'utf8').catch(() => '')).slice(0, 4000);
      const pr = placeOf(dirCwd, text, projects);
      knowledge.push({ project: pr?.id || null, kind: 'memory', title: /^name:\s*(.+)$/m.exec(text)?.[1]?.trim() || f.slice(0, -3), text });
    }
  }

  for (const p of projects) {
    p.artifacts = await artifacts(p.path);
    p.sessions.sort((a, b) => b.at - a.at);
    p.lastAt = Math.max(0, ...p.sessions.map((s) => s.at), ...p.artifacts.map((a) => a.at));
    // Sessions per day for the last 14 days, oldest first: the card's activity strip.
    p.days = Array.from({ length: 14 }, (_, i) => p.sessions.filter((s) => Math.floor((now - s.at) / 864e5) === 13 - i).length);
    p.memories = knowledge.filter((k) => k.project === p.id).length;
  }
  const kept = projects.filter((p) => !p.loose || p.sessions.length);
  return { at: now, projects: kept.sort((a, b) => b.lastAt - a.lastAt), knowledge };
}

// ---- knowledge retrieval: this project first, other projects only when clearly relevant, each line labelled ----
const STOP = new Set('the and for you are was what how can with this that have from not but all any its our out who why when where which will your about into just like'.split(' '));
const words = (s) => new Set(String(s).toLowerCase().match(/[a-z0-9][a-z0-9_-]{2,}/g)?.filter((w) => !STOP.has(w)) || []);
const score = (q, text) => { const t = words(text); let n = 0; for (const w of q) if (t.has(w)) n++; return n; };

// items: [{ project, kind, title, text }]. Returns the prompt context and the other projects it borrowed from.
export function retrieve(query, current, { items = [], names = {}, recent = [] } = {}) {
  const q = words(query);
  const name = (id) => (id ? names[id] || basename(id) : 'General');
  const ranked = items.map((it) => ({ it, s: score(q, `${it.title} ${it.text}`) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const here = ranked.filter((x) => (x.it.project || null) === (current || null)).slice(0, 3);
  const minOther = Math.max(2, Math.ceil(q.size / 2)); // shortcut: keyword overlap, no embeddings (RAM is tight); swap in qwen3-embedding when it isn't
  const other = ranked.filter((x) => (x.it.project || null) !== (current || null) && x.s >= minOther).slice(0, 2);
  const line = (x) => `[${x.it.kind} · project ${name(x.it.project)}] ${x.it.title}: ${x.it.text.replace(/\s+/g, ' ').slice(0, 600)}`;
  const parts = [];
  if (current) parts.push(`The user is working in project "${name(current)}".`);
  if (recent.length) parts.push(`Recent messages in this project:\n${recent.slice(-6).map((c) => `${c.role}: ${String(c.text).slice(0, 300)}`).join('\n')}`);
  if (here.length || other.length) parts.push(`Notes that may help (say which project a fact came from when it is not this one):\n${[...here, ...other].map(line).join('\n')}`);
  return { context: parts.join('\n\n'), sources: [...new Set(other.map((x) => name(x.it.project)))] };
}

// ---- Electron side: cached scan, handlers and the chat hook. Every path and URL comes from the scan, never from the renderer. ----
export function createProjects({ store, openPath, openUrl, runTerminal, log = () => {}, scan = scanProjects, ttlMs = 10 * 60_000 }) {
  let cache = null, running = null;
  const fresh = async (force = false) => {
    if (!force && cache && Date.now() - cache.at < ttlMs) return cache;
    running ??= scan().then((r) => { cache = r; return r; }).catch((e) => { log(`projects scan failed: ${e.message}`); return cache || { at: Date.now(), projects: [], knowledge: [] }; }).finally(() => { running = null; });
    return running;
  };
  const current = () => store.getSettings().chatProject || null;
  const find = (id) => cache?.projects.find((p) => p.id === id);
  const view = (p) => ({ ...p, sessions: p.sessions.slice(0, 30) });

  const handlers = {
    getProjects: async () => { const r = await fresh(); return { at: r.at, current: current(), projects: r.projects.map(view) }; },
    projectAction: async (id, op, sid) => {
      if (op === 'rescan') { await fresh(true); return 'Projects rescanned.'; }
      if (op === 'chat') {
        if (id && !find(id)) return { error: 'Unknown project.' };
        store.setSettings({ chatProject: id || null });
        return id ? `Chat is now in ${find(id).name}.` : 'Chat is now in General.';
      }
      const p = find(id);
      if (!p) return { error: 'Unknown project. Rescan and try again.' };
      if (op === 'folder') { const err = await openPath(p.path); return err ? { error: err } : `Opened ${p.name}.`; }
      if (op === 'github') { if (!p.git?.github) return { error: 'No GitHub remote.' }; await openUrl(p.git.github); return `Opened ${p.git.github}.`; }
      if (op === 'resume') {
        const s = p.sessions.find((x) => x.id === sid);
        if (!s || !UUID.test(s.id)) return { error: 'Unknown session.' };
        await runTerminal(s.cwd, s.id);
        return `Resuming "${s.title}" in a new terminal.`;
      }
      return { error: `Unknown action ${op}.` };
    },
  };

  // Called by chat(): the project tag for new rows, and the labelled context for the local reply.
  async function contextFor(text) {
    const cur = current();
    const r = await fresh();
    const names = Object.fromEntries(r.projects.map((p) => [p.id, p.name]));
    const chats = store.list('chats').filter((c) => c.text && c.role);
    const items = [...r.knowledge, ...chats.filter((c) => c.role === 'user').slice(-400).map((c) => ({ project: c.project || null, kind: 'chat', title: 'Earlier you said', text: c.text }))];
    const recent = chats.filter((c) => (c.project || null) === cur).slice(-7, -1); // the newest row is this message
    return retrieve(text, cur, { items, names, recent });
  }
  return { handlers, contextFor, current, fresh };
}
