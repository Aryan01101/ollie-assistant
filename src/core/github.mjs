// GitHub link (through the user's own `gh` login; Ollie never sees a token) and the project builder: a new folder under
// the projects folder (config paths.projects), git init, and a build mission. Creating and pushing a repo is the agent's job and goes through the guard
// ('publish' asks the user), so nothing here creates, pushes or publishes.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';

export const PROJECTS_DIR = config.paths.projects;
const NAME = /^[a-z0-9][a-z0-9-]{1,40}$/;
const REPO = /^[\w.-]+$/;
const CACHE_MS = 10 * 60000;
const okRepo = (s) => REPO.test(s) && !/^\.+$/.test(s);
const text = (s, max) => String(s ?? '').trim().slice(0, max);

export const isGithubUrl = (u) => {
  try { const x = new URL(String(u)); return x.protocol === 'https:' && x.hostname === 'github.com' && x.href.startsWith('https://github.com/'); } catch { return false; }
};

export function projectPrompt({ name, dir, brief, stack }) {
  return `Build a new project "${name}" in the folder ${dir}. The folder exists and git is initialised there. Work only inside that folder.
The user's brief: ${brief}
Stack: ${stack || 'your choice: pick something simple and standard for this brief'}.
Steps: scaffold the project, build it, write tests and run them until they pass, add a short README with how to run it, and commit to the local git repo.
Do not create a GitHub repo and never push. Publishing is the user's own click in Ollie's hub ("Create private repo"), after the build.
In your final message, give the folder path, how to run it, and the test result.`;
}

// exec(file, args) -> Promise<string> (stdout + stderr), rejects on a non-zero exit. Always execFile, never a shell.
export function createGithub({ exec, store, engine, tell = () => {}, log = () => {}, open = () => {}, root = PROJECTS_DIR, now = Date.now }) {
  let statusCache = null, repoCache = null;

  async function status({ fresh = false } = {}) {
    if (!fresh && statusCache && now() - statusCache.at < CACHE_MS) return statusCache.value;
    let value;
    try {
      const m = (await exec('gh', ['auth', 'status', '--hostname', 'github.com'])).match(/Logged in to github\.com (?:account|as) ([\w-]+)/);
      value = { loggedIn: !!m, account: m?.[1] ?? null };
    } catch (e) {
      value = { loggedIn: false, account: null, error: e.code === 'ENOENT' ? 'gh is not installed' : 'Not logged in' };
    }
    statusCache = { at: now(), value };
    return value;
  }

  async function repos({ limit = 50, fresh = false } = {}) {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > 200) throw new Error('limit must be 1-200');
    if (!fresh && repoCache && repoCache.limit >= n && now() - repoCache.at < CACHE_MS) return repoCache.list.slice(0, n);
    const raw = JSON.parse(await exec('gh', ['repo', 'list', '--json', 'name,url,updatedAt,isPrivate,description', '--limit', String(n)]));
    const list = (Array.isArray(raw) ? raw : []).filter((r) => okRepo(String(r?.name)) && isGithubUrl(r.url))
      .map((r) => ({ name: r.name, url: r.url, updatedAt: r.updatedAt, isPrivate: !!r.isPrivate, description: text(r.description, 300) }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    repoCache = { at: now(), limit: n, list };
    return list;
  }

  async function linkLocal(path) {
    if (typeof path !== 'string' || !path || path.startsWith('-') || !existsSync(path)) throw new Error('No such folder');
    const url = (await exec('git', ['-C', path, 'remote', 'get-url', 'origin'])).trim();
    const m = url.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
    if (!m || !okRepo(m[1]) || !okRepo(m[2])) throw new Error('origin is not a GitHub repo');
    return { url: `https://github.com/${m[1]}/${m[2]}`, repo: `${m[1]}/${m[2]}` };
  }

  async function newProject({ name, brief, stack = '' } = {}) {
    if (typeof name !== 'string' || !NAME.test(name)) throw new Error('Name: 2-41 characters, lower-case letters, digits and dashes, starting with a letter or digit');
    const b = text(brief, 4000), s = text(stack, 200);
    if (!b) throw new Error('Say what to build');
    const dir = join(root, name);
    if (existsSync(dir) || store.list('projects', (p) => p.name === name).length) throw new Error(`${dir} already exists`);
    mkdirSync(root, { recursive: true });
    mkdirSync(dir); // not recursive: fails if it appeared in between
    await exec('git', ['-C', dir, 'init']);
    const missionId = engine.submit(projectPrompt({ name, dir, brief: b, stack: s }), 'chat');
    const p = store.put('projects', { name, path: dir, repoUrl: null, missionId, createdAt: now() });
    log(`project ${name} started`);
    return p;
  }

  // Fill in repo URLs for projects whose agent has pushed since (only on refresh: it runs git per project).
  async function refresh() {
    statusCache = repoCache = null;
    for (const p of store.list('projects', (x) => !x.repoUrl)) {
      try { store.patch('projects', p.id, { repoUrl: (await linkLocal(p.path)).url }); } catch { /* no origin yet */ }
    }
    return getGithub();
  }

  async function getGithub() {
    const st = await status();
    let list = [], error = '';
    if (st.loggedIn) { try { list = await repos(); } catch (e) { error = e.message; } }
    return { status: st, repos: list, error, projects: store.list('projects').sort((a, b) => b.createdAt - a.createdAt) };
  }

  // The user's click in the hub is the approval: at Master the agent guard would not ask before a push, so agents never publish;
  // Ollie runs this one fixed command itself, always private.
  async function publish(id) {
    const p = store.get('projects', id);
    if (!p || p.repoUrl) throw new Error('No unpublished project with that id');
    if (!NAME.test(p.name) || !existsSync(p.path)) throw new Error('Project folder missing');
    if (!(await status({ fresh: true })).loggedIn) throw new Error('Not logged in: run `gh auth login` in a terminal');
    await exec('gh', ['repo', 'create', p.name, '--private', '--source', p.path, '--push']);
    const url = (await linkLocal(p.path)).url;
    store.patch('projects', id, { repoUrl: url });
    log(`project ${p.name} published privately: ${url}`);
    return `Created private repo ${url}`;
  }

  function openUrl(u) {
    if (!isGithubUrl(u)) throw new Error('Only https://github.com/ links open');
    return open(new URL(u).href);
  }

  const command = {
    help: 'pc gh - GitHub login and recent repos\npc new-project <name> <what to build> - a new folder, git and a build mission',
    async run(verb, arg) {
      if (verb === 'gh') {
        const st = await status();
        if (!st.loggedIn) return `GitHub: ${st.error || 'not logged in'}. Run \`gh auth login\` in a terminal.`;
        let list;
        try { list = (await repos()).slice(0, 5); } catch (e) { return `GitHub: signed in as ${st.account}, but listing repos failed: ${e.message}`; }
        return `GitHub: signed in as ${st.account}.\n${list.map((r) => `- ${r.name}${r.isPrivate ? ' (private)' : ''}: ${r.url}`).join('\n') || 'No repos.'}`;
      }
      if (verb === 'new-project') {
        const [, name, brief] = arg.match(/^(\S+)\s+([\s\S]+)$/) ?? [];
        if (!name) return 'Usage: pc new-project <name> <what to build>';
        try {
          const p = await newProject({ name, brief });
          return `Started ${p.name} in ${p.path}. When it's built, press "Create private repo" on the hub's GitHub page to publish it.`;
        } catch (e) { return e.message; }
      }
      return undefined;
    },
  };

  return { status, repos, linkLocal, newProject, publish, refresh, getGithub, openUrl, command,
    handlers: { getGithub, githubRefresh: refresh, projectNew: newProject, projectPublish: publish, openUrl } };
}
