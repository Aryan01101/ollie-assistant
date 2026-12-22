// User config: one JSON file (OLLIE_CONFIG, else %APPDATA%\Ollie\config.json) deep-merged over DEFAULTS.
// No secrets live here: tokens stay in Ollie's DPAPI store (set from the hub), GitHub stays on the user's own `gh auth login`.
// A value of the wrong type is dropped (the default stays) and reported in `problems`; values are never logged.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const SRC = dirname(dirname(fileURLToPath(import.meta.url))); // src/

export const DEFAULTS = Object.freeze({
  assistant: {
    name: 'Ollie',
    hotkey: 'Control+Space', // summons the quick bar (Electron accelerator)
    commandPrefix: 'pc', // "pc status", "pc stop 3"... from WhatsApp, the bar and chat
    callUser: '', // how the assistant addresses you ('' = no name, e.g. "sir", "Sam")
    persona: '', // extra tone lines appended to the built-in persona
    mission: 'help the user get their work done and reach their goals',
  },
  user: { name: '', github: '', timezone: '' }, // timezone '' = this PC's zone
  models: {
    claudePath: '', // '' = `claude` on PATH, else %USERPROFILE%\.local\bin\claude.exe
    tiers: {}, // e.g. { "best": "smart" } routes opus work to sonnet
    backlog: 'haiku',
    ollamaUrl: 'http://127.0.0.1:11434',
    keepAlive: '5m',
    local: { chat: 'qwen3:8b', vision: 'qwen2.5vl:7b' },
  },
  features: {
    whatsapp: false, mail: false, calendar: false, coach: true, scout: false, mind: true, dayplan: true, nudges: true,
    levels: true, closeout: true, upgrade: false, ideas: false, fleet: false, github: true, projects: true, look: true,
    vision: true, remote: true, plugins: true,
  },
  folders: {
    dataDir: '', // '' = %LOCALAPPDATA%\Ollie\data (OLLIE_DATA_DIR wins)
    projectsDir: '', // '' = ~/OllieProjects: new missions, GitHub projects, scout jobs
    projectRoots: [], // extra folders scanned for projects: [{ "path": "D:\\code", "children": true }]
    repo: '', // '' = the folder above src/ (self-upgrade and fleet use its git)
    worktreeRoot: '', // '' = <repo>-wt
  },
  microsoft: { clientId: '', tenant: 'consumers' }, // your own Entra app id for mail/calendar; see config.example.json
  remote: { host: '127.0.0.1', port: 47821, publicUrl: '' },
  pet: { show: true, color: '', trackCursor: true },
  yield: { heavyApps: [], games: [], minFreeGb: 6, resumeAfterMin: 3 },
  coach: { blockList: [], quietHours: [23, 7] },
  scout: { location: '', queries: [], themes: '', pitch: '' },
  mind: { seedGoals: [] }, // [{ "title": "Run a 10k", "due": "2027-06-01" }]
  levels: { headlineGoals: [], claimKinds: {} }, // claimKinds: { "marathon": { "label": "Marathon finished", "tier": "major", "stat": "vitality" } }
  plugins: { disabled: [] },
});

const kind = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
const isObj = (v) => kind(v) === 'object';

// Deep merge: objects recurse, arrays and scalars replace. Keys the defaults have must keep their type; a default {} (tiers)
// takes any object. Keys starting with _ are notes and skipped. Unknown top-level sections are kept (plugin settings), unknown keys inside known sections are dropped.
export function merge(base, over, path = '', problems = []) {
  const out = structuredClone(base);
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    const p = path ? `${path}.${k}` : k;
    if (k.startsWith('_')) continue; // "_help" notes in config.example.json
    if (!(k in base)) { if (!path) out[k] = v; else problems.push(`${p}: unknown key`); continue; }
    if (kind(v) !== kind(base[k])) { problems.push(`${p}: expected ${kind(base[k])}`); continue; }
    out[k] = isObj(v) && Object.keys(base[k]).length ? merge(base[k], v, p, problems) : structuredClone(v);
  }
  return out;
}

export const configPath = (env = process.env) => env.OLLIE_CONFIG || join(env.APPDATA || join(os.homedir(), 'AppData', 'Roaming'), 'Ollie', 'config.json');

export function loadConfig({ env = process.env, file = configPath(env) } = {}) {
  const problems = [];
  let user = {};
  if (existsSync(file)) {
    try { user = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { problems.push(`config.json is not valid JSON (${e.message.split('\n')[0]})`); }
  }
  const c = merge(DEFAULTS, user, '', problems);
  const home = os.homedir();
  const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  c.dir = dirname(file);
  c.file = file;
  c.paths = {
    data: env.OLLIE_DATA_DIR || c.folders.dataDir || join(local, 'Ollie', 'data'),
    projects: c.folders.projectsDir || join(home, 'OllieProjects'),
    repo: c.folders.repo || dirname(SRC),
    plugins: join(dirname(file), 'plugins'),
  };
  c.paths.logs = join(c.paths.data, '..', 'logs');
  c.paths.worktrees = c.folders.worktreeRoot || `${c.paths.repo}-wt`;
  c.problems = problems;
  return c;
}

// The process-wide config, read once at start. Tests set OLLIE_CONFIG before importing, or call loadConfig().
export const config = loadConfig();
