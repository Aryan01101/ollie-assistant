import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanProjects, githubUrl, retrieve, createProjects, keyOf } from './projects.mjs';
import { PAGES } from '../ui/dashboard/pages.mjs';

const ID1 = '11111111-1111-4111-8111-111111111111', ID2 = '22222222-2222-4222-8222-222222222222', ID3 = '33333333-3333-4333-8333-333333333333';
const line = (o) => `${JSON.stringify(o)}\n`;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ollie-proj-'));
  const ai = join(root, 'code'), client = join(root, 'clientwork'), home = join(root, 'home'), claude = join(root, 'claude');
  mkdirSync(join(ai, 'ollie', '.git'), { recursive: true });
  writeFileSync(join(ai, 'ollie', '.git', 'config'), '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:someone/ollie.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n');
  writeFileSync(join(ai, 'ollie', '.git', 'HEAD'), 'ref: refs/heads/master\n');
  mkdirSync(join(ai, 'ollie', 'docs'));
  writeFileSync(join(ai, 'ollie', 'README.md'), '# ollie');
  writeFileSync(join(ai, 'ollie', 'docs', 'design.md'), '# design');
  writeFileSync(join(ai, 'ollie', 'package.json'), '{}');
  mkdirSync(join(ai, 'demo-app'));
  mkdirSync(join(ai, '_dl'));
  mkdirSync(join(client, '20261126'), { recursive: true });
  mkdirSync(home);
  const sess = join(claude, 'C--home');
  mkdirSync(join(sess, 'memory'), { recursive: true });
  const pad = 'x'.repeat(3000);
  // Started in ollie's folder.
  writeFileSync(join(sess, `${ID1}.jsonl`), line({ cwd: join(ai, 'ollie'), pad }) + line({ type: 'user', message: { role: 'user', content: 'fix the hub' } }) + line({ aiTitle: 'Hub fix' }));
  // Started in home but works on clientwork files: placed by path mentions.
  const clientTalk = Array(4).fill(join(client, '20261126', 'a.txt')).join(' ');
  writeFileSync(join(sess, `${ID2}.jsonl`), line({ cwd: home, pad }) + line({ type: 'user', message: { role: 'user', content: `report run ${clientTalk}` } }));
  // Home, nothing else: a loose "home" project.
  writeFileSync(join(sess, `${ID3}.jsonl`), line({ cwd: home, pad }) + line({ type: 'user', message: { role: 'user', content: 'hello' } }));
  writeFileSync(join(sess, 'not-a-session.jsonl'), line({ cwd: home, pad }));
  writeFileSync(join(sess, 'memory', 'demo-app.md'), `---\nname: demo-app\n---\nThe app lives in ${join(ai, 'ollie')}. Repo ${join(ai, 'ollie')} has tests. Build ${join(ai, 'ollie')} with npm. Desktop widget.`);
  writeFileSync(join(sess, 'memory', 'MEMORY.md'), 'index');
  const roots = [{ path: ai, children: true }, { path: client, children: false }, { path: join(root, 'missing'), children: true }];
  return { root, ai, client, home, claude, roots };
}

test('githubUrl accepts GitHub remotes only', () => {
  assert.equal(githubUrl('git@github.com:a/b.git'), 'https://github.com/a/b');
  assert.equal(githubUrl('https://github.com/a/b-c.d'), 'https://github.com/a/b-c.d');
  assert.equal(githubUrl('https://token@github.com/a/b.git'), 'https://github.com/a/b');
  assert.equal(githubUrl('https://gitlab.com/a/b'), null);
  assert.equal(githubUrl('https://github.com.evil.io/a/b'), null);
  assert.equal(githubUrl(null), null);
});

test('scan finds folders, git remotes, artifacts, sessions by cwd or by path mentions, and memory notes', async () => {
  const f = fixture();
  const before = readdirSync(join(f.ai, 'ollie')).map((n) => [n, statSync(join(f.ai, 'ollie', n)).mtimeMs]);
  const r = await scanProjects({ roots: f.roots, claudeDir: f.claude, now: Date.now() });
  const by = Object.fromEntries(r.projects.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(by).sort(), ['clientwork', 'demo-app', 'home', 'ollie']);
  assert.equal(by.ollie.git.github, 'https://github.com/someone/ollie');
  assert.equal(by.ollie.git.branch, 'master');
  assert.deepEqual(by.ollie.artifacts.map((a) => a.name).sort(), ['README.md', 'docs\\design.md']);
  assert.deepEqual(by.ollie.sessions.map((s) => [s.id, s.title]), [[ID1, 'Hub fix']]);
  assert.deepEqual(by.clientwork.sessions.map((s) => s.id), [ID2]);
  assert.equal(by.clientwork.sessions[0].cwd, f.home); // resume still runs where the session started
  assert.deepEqual(by.home.sessions.map((s) => [s.id, s.title]), [[ID3, 'hello']]);
  assert.equal(by.ollie.days.at(-1), 1);
  assert.deepEqual(r.knowledge.map((k) => [k.title, k.project]), [['demo-app', keyOf(join(f.ai, 'ollie'))]]);
  assert.equal(by.ollie.memories, 1);
  assert.deepEqual(readdirSync(join(f.ai, 'ollie')).map((n) => [n, statSync(join(f.ai, 'ollie', n)).mtimeMs]), before, 'scan is read-only');
});

test('retrieve: this project first, other projects only when clearly relevant, labelled', () => {
  const items = [
    { project: 'a', kind: 'chat', title: 'Earlier you said', text: 'the render engine uses blender exports' },
    { project: 'b', kind: 'memory', title: 'demo-app', text: 'Ollie desktop widget electron dashboard' },
    { project: 'b', kind: 'memory', title: 'weak', text: 'render' },
  ];
  const names = { a: 'clientwork', b: 'ollie' };
  const r1 = retrieve('how does the render engine work', 'a', { items, names });
  assert.match(r1.context, /project "clientwork"/);
  assert.match(r1.context, /\[chat · project clientwork\] .*blender/);
  assert.doesNotMatch(r1.context, /weak/, 'one shared word is not enough to borrow from another project');
  assert.deepEqual(r1.sources, []);
  const r2 = retrieve('what does the ollie desktop widget dashboard show', 'a', { items, names, recent: [{ role: 'user', text: 'hi' }] });
  assert.match(r2.context, /\[memory · project ollie\] demo-app/);
  assert.match(r2.context, /user: hi/);
  assert.deepEqual(r2.sources, ['ollie']);
  assert.equal(retrieve('zzz', null, { items }).context, '');
});

test('createProjects: actions use scanned paths only and the chat project lives in settings', async () => {
  const p1 = { id: 'd:\\work\\ollie', name: 'ollie', path: 'D:\\work\\ollie', git: { github: 'https://github.com/a/b' }, sessions: [{ id: ID1, cwd: 'D:\\work\\ollie', title: 't', at: 1 }], artifacts: [] };
  const p2 = { id: 'd:\\clientwork', name: 'clientwork', path: 'D:\\clientwork', git: null, sessions: [], artifacts: [] };
  let settings = {}; const chats = [{ role: 'user', text: 'render engine blender', project: 'd:\\clientwork' }, { role: 'user', text: 'now', project: 'd:\\clientwork' }];
  const store = { getSettings: () => settings, setSettings: (x) => { settings = { ...settings, ...x }; }, list: () => chats };
  const calls = [];
  const P = createProjects({ store, scan: async () => ({ at: Date.now(), projects: [p1, p2], knowledge: [] }),
    openPath: async (p) => { calls.push(['open', p]); return ''; }, openUrl: async (u) => calls.push(['url', u]), runTerminal: async (cwd, id) => calls.push(['wt', cwd, id]) });
  const v = await P.handlers.getProjects();
  assert.equal(v.projects.length, 2);
  assert.equal(v.current, null);
  assert.match(await P.handlers.projectAction(p1.id, 'folder'), /Opened ollie/);
  await P.handlers.projectAction(p1.id, 'github');
  assert.match(await P.handlers.projectAction(p1.id, 'resume', ID1), /Resuming/);
  assert.ok((await P.handlers.projectAction(p1.id, 'resume', ID2)).error, 'a session from another project is refused');
  assert.ok((await P.handlers.projectAction(p2.id, 'github')).error);
  assert.ok((await P.handlers.projectAction('C:\\Windows', 'folder')).error, 'a path the scan did not find is refused');
  assert.deepEqual(calls, [['open', 'D:\\work\\ollie'], ['url', 'https://github.com/a/b'], ['wt', 'D:\\work\\ollie', ID1]]);
  assert.ok((await P.handlers.projectAction('nope', 'chat')).error);
  await P.handlers.projectAction(p2.id, 'chat');
  assert.equal(P.current(), 'd:\\clientwork');
  const k = await P.contextFor('how does the render engine work');
  assert.match(k.context, /project "clientwork"/);
  assert.match(k.context, /blender/);
  await P.handlers.projectAction(null, 'chat');
  assert.equal(P.current(), null);
});

test('Projects page and Chat: tiles, actions by id, project filter, sources, everything escaped', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const now = Date.now();
  const proj = { id: 'd:\\work\\x', name: bad, path: bad, git: { branch: bad, github: 'https://github.com/a/b' }, memories: 1, lastAt: now, days: [0, 1, 2],
    sessions: [{ id: ID1, cwd: bad, title: bad, at: now }], artifacts: [{ name: bad, path: 'C:\\x\\a.md', kind: 'docs', at: now }] };
  const D = { now, state: { chats: [
    { id: 'c1', role: 'user', text: 'in general', at: 1 },
    { id: 'c2', role: 'user', text: 'in x', at: 2, project: proj.id },
    { id: 'c3', role: 'ollie', text: 'answer', at: 3, project: proj.id, sources: [bad] }] },
  projects: { at: now, current: proj.id, projects: [proj] } };
  const html = PAGES.projects(D, {});
  assert.doesNotMatch(html, /<img/);
  for (const op of ['folder', 'github']) assert.match(html, new RegExp(`data-act="proj" data-op="${op}" data-id="d:\\\\work\\\\x"`));
  assert.match(html, new RegExp(`data-op="resume" data-id="d:\\\\work\\\\x" data-sid="${ID1}"`));
  assert.match(html, /In chat/);
  assert.match(html, /Active in the last 14 days/);
  const chat = PAGES.chat(D, {});
  assert.doesNotMatch(chat, /<img/);
  assert.doesNotMatch(chat, /in general/);
  assert.match(chat, /in x/);
  assert.match(chat, /class="src"/);
  assert.match(chat, /data-chatproj/);
  assert.match(PAGES.chat({ ...D, projects: { ...D.projects, current: null } }, {}), /in general/);
  assert.match(PAGES.projects({ now }, {}), /Scanning/);
});
