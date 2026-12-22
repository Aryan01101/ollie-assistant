import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { createGithub, isGithubUrl, projectPrompt } from './github.mjs';
import { PAGES } from '../ui/dashboard/pages.mjs';

const LOGGED_IN = 'github.com\n  ✓ Logged in to github.com account octo-cat (keyring)\n  - Token: gho_****\n';
const REPOS = JSON.stringify([
  { name: 'old', url: 'https://github.com/octo-cat/old', updatedAt: '2026-01-01T00:00:00Z', isPrivate: false, description: '' },
  { name: 'new', url: 'https://github.com/octo-cat/new', updatedAt: '2026-12-01T00:00:00Z', isPrivate: true, description: 'd' },
  { name: 'evil', url: 'javascript:alert(1)', updatedAt: '2026-12-02T00:00:00Z' },
]);

function setup({ auth = async () => LOGGED_IN, origin = 'https://github.com/octo-cat/new.git' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gh-'));
  const store = createStore(join(dir, 'data'));
  const calls = [], missions = [], opened = [];
  const exec = async (file, args) => {
    calls.push([file, ...args]);
    if (file === 'gh' && args[0] === 'auth') return auth();
    if (file === 'gh' && args[0] === 'repo') return REPOS;
    if (file === 'git' && args.includes('remote')) return `${origin}\n`;
    return '';
  };
  const engine = { submit: (text, source) => { missions.push({ text, source }); return `m${missions.length}`; } };
  const root = join(dir, 'projects');
  const gh = createGithub({ exec, store, engine, root, open: (u) => opened.push(u) });
  return { gh, store, calls, missions, opened, root, dir };
}

test('status: logged in, logged out and gh missing', async () => {
  assert.deepEqual(await setup().gh.status(), { loggedIn: true, account: 'octo-cat' });
  const out = await setup({ auth: async () => { throw Object.assign(new Error('exit 1'), { code: 1 }); } }).gh.status();
  assert.equal(out.loggedIn, false);
  const missing = await setup({ auth: async () => { throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }); } }).gh.status();
  assert.match(missing.error, /not installed/);
  const { gh } = setup({ auth: async () => { throw new Error('x'); } });
  assert.match(await gh.command.run('gh', ''), /gh auth login/);
});

test('repos: newest first, only github.com URLs, cached, limit checked', async () => {
  const { gh, calls } = setup();
  const r = await gh.repos({ limit: 10 });
  assert.deepEqual(r.map((x) => x.name), ['new', 'old']);
  await gh.repos({ limit: 5 });
  assert.equal(calls.filter((c) => c[1] === 'repo').length, 1);
  await assert.rejects(gh.repos({ limit: '5; calc' }), /limit/);
  assert.match(await gh.command.run('gh', ''), /signed in as octo-cat[\s\S]*new \(private\)/);
});

test('linkLocal: needs a real folder and a GitHub origin', async () => {
  const { gh, dir } = setup();
  assert.deepEqual(await gh.linkLocal(dir), { url: 'https://github.com/octo-cat/new', repo: 'octo-cat/new' });
  await assert.rejects(gh.linkLocal(join(dir, 'nope')), /No such folder/);
  await assert.rejects(gh.linkLocal('--upload-pack=calc'), /No such folder/);
  await assert.rejects(setup({ origin: 'https://evil.com/a/b' }).gh.linkLocal(dir), /not a GitHub/);
  await assert.rejects(setup({ origin: 'https://github.com/a/..' }).gh.linkLocal(dir), /not a GitHub/);
});

test('newProject: validates the name, refuses injection and an existing folder', async () => {
  const { gh, root, missions, calls } = setup();
  for (const name of ['my app', 'a;calc', '..', '../x', 'A', 'x', '-x', 'a/b', 'a&b', 'x'.repeat(42), 'Up']) {
    await assert.rejects(gh.newProject({ name, brief: 'b' }), /Name/, name);
  }
  await assert.rejects(gh.newProject({ name: 'ok-1', brief: '  ' }), /what to build/);
  assert.equal(missions.length, 0);
  mkdirSync(join(root, 'taken'), { recursive: true });
  await assert.rejects(gh.newProject({ name: 'taken', brief: 'b' }), /already exists/);
  assert.equal(missions.length, 0);
  const p = await gh.newProject({ name: 'todo-app', brief: 'a todo list', stack: 'node' });
  assert.ok(existsSync(join(root, 'todo-app')));
  assert.deepEqual(calls.at(-1), ['git', '-C', join(root, 'todo-app'), 'init']);
  assert.equal(p.missionId, 'm1');
  assert.equal(p.repoUrl, null);
  await assert.rejects(gh.newProject({ name: 'todo-app', brief: 'b' }), /already exists/);
  assert.match(await gh.command.run('new-project', 'bad;name do it'), /Name/);
  assert.match(await gh.command.run('new-project', 'cli-tool a cli'), /Started cli-tool/);
});

test('agents never publish: the prompt forbids repo creation; only the hub click runs gh repo create, private', async () => {
  const { gh, missions, calls, store } = setup();
  const p = await gh.newProject({ name: 'site', brief: 'a site' });
  assert.doesNotMatch(missions[0].text, /gh repo create/);
  assert.match(missions[0].text, /never push/);
  assert.match(await gh.handlers.projectPublish(p.id), /private repo https:\/\/github\.com\/octo-cat\/new/);
  const create = calls.find((c) => c[0] === 'gh' && c[1] === 'repo' && c[2] === 'create');
  assert.deepEqual(create, ['gh', 'repo', 'create', 'site', '--private', '--source', p.path, '--push']);
  assert.equal(store.get('projects', p.id).repoUrl, 'https://github.com/octo-cat/new');
  await assert.rejects(gh.handlers.projectPublish(p.id), /No unpublished/); // once only
  await assert.rejects(gh.handlers.projectPublish('nope'), /No unpublished/);
});

test('openUrl: only https://github.com/', async () => {
  const { gh, opened } = setup();
  gh.handlers.openUrl('https://github.com/octo-cat/new');
  for (const u of ['http://github.com/a', 'https://github.com.evil.com/a', 'https://evil.com/github.com/', 'javascript:alert(1)', 'file:///C:/x', 'https://gist.github.com/a', 42]) {
    assert.throws(() => gh.handlers.openUrl(u), /Only/, String(u));
  }
  assert.deepEqual(opened, ['https://github.com/octo-cat/new']);
  assert.equal(isGithubUrl('https://github.com@evil.com/'), false);
});

test('hub page escapes repo and project text', async () => {
  const bad = '<img src=x onerror=alert(1)>';
  const D = { now: 0, state: {}, github: { status: { loggedIn: true, account: bad },
    repos: [{ name: bad, url: 'https://github.com/a/b', updatedAt: '2026-12-01T00:00:00Z', isPrivate: true, description: bad }],
    projects: [{ id: '1', name: bad, path: bad, repoUrl: '"><script>', createdAt: 0 }] } };
  for (const html of [PAGES.github(D, {}), PAGES.tools(D, {})]) {
    assert.doesNotMatch(html, /<img|<script/);
  }
  assert.match(PAGES.github(D, {}), /data-form="project"/);
  assert.match(PAGES.github({ state: {}, github: { status: { loggedIn: false }, repos: [], projects: [] } }, {}), /gh auth login/);
  assert.match(PAGES.github({ state: {} }, {}), /not connected/);
});
