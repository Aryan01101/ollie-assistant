// Smoke test of the REAL main.mjs: boots a second, sandboxed Ollie next to the running one and checks every region starts.
// Sandbox (main.mjs OLLIE_SMOKE + OLLIE_DATA_DIR): temp data and userData, no single-instance lock, no WhatsApp, no hotkeys,
// no windows shown, no tray, no toasts, no claude jobs, no local models, every fetch answered 404 offline, remote API on a free port, an empty temp config.json.
// Run: npm run smoke (in src). Exit code 0 = pass.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { dayKey } from '../core/dayplan.mjs';
import { makeClaim } from '../core/levels.mjs';
import { DEFAULT_SETTINGS } from '../core/store.mjs';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const REAL_CTX = join(process.env.LOCALAPPDATA ?? '', 'Ollie', 'data', 'ctx.json'); // the default data folder
const mtime = (f) => (existsSync(f) ? statSync(f).mtimeMs : 0);
const realCtxBefore = mtime(REAL_CTX);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 1. temp data with seed JSON (no wa-auth, no tokens, no .bin files) ----
const root = mkdtempSync(join(tmpdir(), 'ollie-smoke-'));
const DATA = join(root, 'data'), LOG = join(root, 'logs', 'ollie.log');
mkdirSync(DATA, { recursive: true });
const put = (name, v) => writeFileSync(join(DATA, `${name}.json`), JSON.stringify(v));
const now = Date.now(), today = dayKey(now), token = randomBytes(32).toString('hex');
put('settings', { ...DEFAULT_SETTINGS, owner: { name: 'Smoke Owner', github: 'smoke-owner' },
  tools: { ...DEFAULT_SETTINGS.tools, screen: false }, coach: { ...DEFAULT_SETTINGS.coach, quietHours: [0, 0], dailyReportHour: 0 }, // never quiet, report hour passed: nudge and close-out can fire
  upgrade: { ...DEFAULT_SETTINGS.upgrade, enabled: false }, scout: { ...DEFAULT_SETTINGS.scout, enabled: false }, visuals: { trackCursor: false } });
put('goals', [{ id: 'g1', title: 'Smoke goal', due: '2027-12-31', status: 'active', progress: 10, notes: '', updatedAt: now }]);
put('backlog', [{ id: 'b1', goalId: 'g1', title: 'Smoke backlog step', minutes: 30, order: 0, status: 'open', createdAt: now }]);
const task = (k, title) => ({ id: `${today}:${k}`, key: k, title, minutes: 30, goalId: 'g1', status: 'open' });
put('days', [{ id: 'd1', date: today, dayType: null, light: false, tasks: [task('t1', 'Smoke task one'), task('t2', 'Smoke task two')],
  builtAt: now, asked: ['g1'], reported: false, moreAsked: false, plan: { at: now, taskId: `${today}:t2` } }]);
put('claims', [{ id: 'c1', ...makeClaim({ kind: 'pr', proof: 'https://github.com/example/demo/pull/1' }, now) }]);
writeFileSync(join(DATA, 'remote-token.txt'), token);
// No user config at all (a fresh install runs on defaults): OLLIE_CONFIG names a file that does not exist, never the real
// %APPDATA%\Ollie\config.json. USERPROFILE moves the default projects folder (~\OllieProjects) into the sandbox.
const CONFIG = join(root, 'config.json');

// ---- 2. launch ----
const env = { ...process.env, OLLIE_DATA_DIR: DATA, OLLIE_CONFIG: CONFIG, OLLIE_SMOKE: '1', USERPROFILE: root };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [SRC], { cwd: SRC, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let exited = null, stderr = '';
child.on('exit', (code) => { exited = code ?? -1; });
child.stdout.resume();
child.stderr.on('data', (b) => { stderr += b; });

const fails = [], ok = (cond, what) => { if (!cond) fails.push(what); console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); };
const readLog = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8') : '');
async function waitFor(re, ms) {
  for (const end = Date.now() + ms; Date.now() < end && exited === null; await sleep(250)) { const m = re.exec(readLog()); if (m) return m; }
  return re.exec(readLog());
}

try {
  // ---- 3/4. start and regions ----
  ok(await waitFor(/smoke ready/, 60000), 'booted to "smoke ready" within 60 s');
  const port = (await waitFor(/Remote app on http:\/\/127\.0\.0\.1:(\d+)/, 5000))?.[1];
  ok(port && port !== '47821', `remote API on a free port (${port})`);
  ok(/Ollie started/.test(readLog()), 'log shows "Ollie started"');
  ok(!existsSync(CONFIG), 'ran with no config.json (defaults only)');

  // ---- 5. remote routes ----
  const auth = { authorization: `Bearer ${token}` };
  const get = async (p, h = auth) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { headers: h }); return { status: r.status, body: await r.text() }; };
  for (const p of ['/day', '/level', '/needs', '/chat']) {
    const r = await get(p);
    let j = null; try { j = JSON.parse(r.body); } catch {}
    ok(r.status === 200 && j && typeof j === 'object', `GET ${p} -> ${r.status}`);
  }
  ok((await get('/day', {})).status === 401, 'GET /day without the token -> 401');
  const app = await get('/app', {});
  ok(app.status === 200 && /<html/i.test(app.body), `GET /app -> ${app.status} html`);
  const chat = await fetch(`http://127.0.0.1:${port}/chat`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'smoke hello' }) });
  ok(chat.status === 200, `POST /chat -> ${chat.status}`);
  const did = await fetch(`http://127.0.0.1:${port}/day`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ op: 'did', n: 1 }) });
  ok(did.status === 200, `POST /day did 1 -> ${did.status}`);

  // ---- 6. hub IPC (done inside main from the hidden companion window) ----
  for (const fn of ['getDayPlan', 'getLevels', 'getKnows', 'getConfig']) ok(new RegExp(`smoke ipc ${fn}: ok \\d+`).test(readLog()), `IPC ${fn}`);

  // ---- 7. nudge path ----
  const nudge = /nudge back: (.+)/.exec(readLog());
  ok(nudge, `v2.onBack('back') logged "nudge back: ${nudge?.[1] ?? '?'}"`);

  // claims verifier timer: ran offline against the seeded PR claim
  await waitFor(/fetch blocked api\.github\.com/, 5000);
  ok(/fetch blocked api\.github\.com/.test(readLog()), 'claims verifier ran (offline)');
  ok(JSON.parse(readFileSync(join(DATA, 'claims.json'), 'utf8'))[0].checkedAt, 'claim got checkedAt');

  // One full minute, so every 60 s timer (day plan, plan nudge, close-out and review, coach) ticks at least once.
  console.log('...waiting 65 s for the minute timers');
  await sleep(65000);
  ok(exited === null, 'still running after the minute timers');
  // Ollie correctly holds its timers while the real PC is busy (low RAM, a game or a full-screen app), so these two can only be checked when it isn't.
  const busy = /yield: on|nudge back: fullscreen/.test(readLog());
  if (busy) console.log('skip close-out and plan nudge: the PC was busy (yield on or a full-screen app), so Ollie held them as designed');
  else {
  ok(/closeout: (pet|tell)/.test(readLog()), `close-out fired (${/closeout: (\w+)/.exec(readLog())?.[1] ?? '?'})`);
  ok(/nudge plan: /.test(readLog()), `plan nudge ticked ("${/nudge plan: (.+)/.exec(readLog())?.[1] ?? '?'}")`);
  }
} finally {
  // ---- 8. quit cleanly ----
  writeFileSync(join(DATA, 'smoke-quit'), '');
  for (let i = 0; i < 80 && exited === null; i++) await sleep(250);
  ok(exited !== null, `Ollie quit on its own (exit ${exited})`);
  if (exited === null) try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}

const log = readLog();
const bad = log.split('\n').filter((l) => /fail|unhandled|uncaught|not started|renderer gone|is taken/i.test(l));
ok(!bad.length, `no failure lines in the log${bad.length ? `:\n  ${bad.join('\n  ')}` : ''}`);
const refused = (log.match(/smoke: agent refused/g) || []).length;
console.log(`info: ${refused} claude job(s) asked for and refused; fetches blocked: ${[...new Set(log.match(/fetch blocked \S+/g) || [])].join(', ') || 'none'}`);
ok(mtime(REAL_CTX) === realCtxBefore, `real ${REAL_CTX} untouched`);
if (fails.length && stderr.trim()) console.log(`--- electron stderr ---\n${stderr.slice(-3000)}`);
if (fails.length || process.env.SMOKE_LOG) console.log(`--- log ---\n${log.slice(-6000)}`);

await sleep(500); // Electron's last file handles
try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log(`note: temp dir left at ${root}: ${e.message}`); }
console.log(fails.length ? `\nSMOKE FAILED: ${fails.length} check(s)` : '\nSMOKE PASSED');
process.exit(fails.length ? 1 : 0);
