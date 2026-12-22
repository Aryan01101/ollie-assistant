// Ollie Electron main: wires store, engine, server, WhatsApp, alarms, presence and vision to the pet, bar and dashboard.
import { app, BrowserWindow, Tray, Menu, Notification, globalShortcut, ipcMain, powerMonitor, screen, shell, clipboard, desktopCapturer, nativeImage, safeStorage } from 'electron';
import { appendFileSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync, watchFile, statSync } from 'node:fs';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { dirname, join, basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { createStore } from './core/store.mjs';
import { createEngine } from './core/engine.mjs';
import { runAgent } from './core/agent.mjs';
import { planMission } from './core/planner.mjs';
import { buildAgentFiles } from './core/agent-settings.mjs';
import { startServer } from './core/server.mjs';
import { createAlarms } from './core/alarms.mjs';
import { search } from './core/search.mjs';
import { routeChat } from './core/router.mjs';
import { chat as ollamaChat, chatReply, describeImage, ownModels, setGate, setOnLocal, unloadModels } from './core/ollama.mjs';
import { pickModel, createModelLog, TIERS, LOCAL } from './core/models.mjs';
import { yieldReason, createYield } from './core/yield.mjs';
import { createUsage } from './core/usage.mjs';
import { listProcesses } from './core/blocker.mjs';
import { say as inVoice, suggestNext } from './core/persona.mjs';
import { readTurn, createWatcher, outLine, PROJECTS_ROOT } from './core/watch.mjs';
import { createMail } from './core/mail.mjs';
import { createInbox } from './core/inbox.mjs';
import { handleCommand, runExtra, pcCommand } from './core/commands.mjs';
import { listSessions } from './core/sessions.mjs';
import { derivePetState } from './core/petstate.mjs';
import { createVision, foregroundTitle, foregroundWindow } from './core/vision.mjs';
import { createLook, lookQuestion, lookJob, fitSize, LOOK_MAX } from './core/look.mjs';
import { sysStats, gpuLoaded } from './core/sysstats.mjs';
import { hubFacts } from './core/hub.mjs';
import { config } from './core/config.mjs';
import { loadPlugins } from './core/plugins.mjs';

const SRC = dirname(fileURLToPath(import.meta.url));
// Not next to the app: the packaged install folder is replaced on every update. config.mjs: OLLIE_DATA_DIR, else
// folders.dataDir, else %LOCALAPPDATA%\Ollie\data; logs go next to it. OLLIE_SMOKE is for e2e/main-smoke.mjs (a sandboxed second Ollie).
const DATA = config.paths.data;
const LOGS = config.paths.logs;
const NAME = config.assistant.name;
const SMOKE = process.env.OLLIE_SMOKE === '1';
if (SMOKE) {
  if (!process.env.OLLIE_DATA_DIR) { console.error('OLLIE_SMOKE needs OLLIE_DATA_DIR: never smoke-test on the real data'); process.exit(1); }
  app.setPath('userData', join(DATA, '..', 'userData'));
  Notification.prototype.show = function () {}; // no toasts from the smoke run
  // Offline: every fetch in this process answers 404 (so the claim verifier runs, sees "no match", and nothing leaves the PC).
  const seen = new Set();
  globalThis.fetch = async (u) => { const h = new URL(String(u?.url ?? u)).host; if (!seen.has(h)) { seen.add(h); log(`smoke: fetch blocked ${h}`); } return new Response('{}', { status: 404 }); };
}
// Hooks, the MCP server and bin run as separate processes, so they must sit outside app.asar.
// asar is off, so the hook, MCP server and bin run straight from the app folder (they need its node_modules).
const SCRIPTS = SRC;
// They run on Electron's own binary as node: no dependency on a 'node' on PATH.
// OLLIE_DATA_DIR / OLLIE_ROOT / OLLIE_CONFIG_DIR tell the guard hook which folders are Ollie's own (core/guard.mjs).
const NODE_ENV = { ELECTRON_RUN_AS_NODE: '1', OLLIE_NODE: process.execPath, OLLIE_AGENT: '1', OLLIE_DATA_DIR: DATA, OLLIE_ROOT: config.paths.repo, OLLIE_CONFIG_DIR: config.dir };
const AWAY_IDLE_SEC = 600;

mkdirSync(LOGS, { recursive: true });
const log = (msg) => {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  try { appendFileSync(join(LOGS, 'ollie.log'), line + '\n'); } catch {}
};
// Key names only, never values.
for (const p of config.problems) log(`config: ${p} (default used)`);
mkdirSync(config.paths.projects, { recursive: true }); // where missions start by default

if (!SMOKE && !app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
// Top-level await of whenReady deadlocks an ESM main (it blocks 'ready'), so the app body runs in a function.
app.whenReady().then(main).catch(async (e) => {
  log(`startup failed: ${e?.stack || e}`);
  // <protected boot-rescue>
  // A broken upgrade that fails here never reaches the boot counter in the upgrade stream: count it now, roll back on the 3rd.
  try {
    const { spawn } = await import('node:child_process');
    (await import('./core/upgrade.mjs')).rescueStartup({ dataDir: DATA, log,
      install: (file) => spawn(file, ['/S'], { detached: true, windowsHide: true, stdio: 'ignore' }).unref() }); // per-user NSIS, never elevated
  } catch (x) { log(`startup rescue failed: ${x?.message || x}`); }
  // </protected boot-rescue>
  app.exit(1);
});

async function main() {
app.setAppUserModelId('local.ollie');
process.on('unhandledRejection', (e) => log(`unhandled: ${e?.stack || e}`));

// ---- core ----
const store = createStore(DATA);
let away = false, locked = false, paused = false;
// The hook asks the core for level/away/alwaysAllow over the token-checked /ctx endpoint; only port+token are on disk.
const getCtx = () => { const s = store.getSettings(); return { level: s.level, away, alwaysAllow: s.alwaysAllow }; };
// <protected settings-guard>
// Revert outside edits to settings.json (e.g. an agent trying to loosen its own limits).
let settingsSelfWrite = 0;
store.on('change', ({ coll }) => { if (coll === 'settings') settingsSelfWrite = Date.now(); });
watchFile(join(DATA, 'settings.json'), { interval: 2000 }, () => {
  if (Date.now() - settingsSelfWrite < 3000) return;
  let onDisk; try { onDisk = readFileSync(join(DATA, 'settings.json'), 'utf8'); } catch { onDisk = ''; }
  try { if (JSON.stringify(JSON.parse(onDisk)) === JSON.stringify(store.getSettings())) return; } catch {}
  log('settings.json was changed outside Ollie: reverted');
  store.setSettings({});
  new Notification({ title: NAME, body: "Something changed Ollie's settings file from outside. The change was undone." }).show();
});
// </protected settings-guard>

let wa = null;
const waSend = (text) => wa?.isConnected() && wa.send(text).catch((e) => log(`WhatsApp send failed: ${e.message}`));
// Delivery rule: at the PC -> desktop, away -> WhatsApp, urgent -> both.
// Hush: in quiet hours or while a game runs, non-urgent messages wait and go out together once it ends (no 3 am buzz,
// no toast over a game). `yielding` is created further down, hence the guard.
const held = [];
const gamingNow = () => { try { return yielding.get().on; } catch { return false; } };
const hushReason = () => {
  const [a, b] = store.getSettings().coach?.quietHours || [23, 7], h = new Date().getHours();
  if (a !== b && (a < b ? h >= a && h < b : h >= a || h < b)) return 'quiet';
  return gamingNow() ? 'gaming' : '';
};
const deliver = (text, urgent) => {
  if (!away || urgent) new Notification({ title: NAME, body: text }).show();
  if (away || urgent) waSend(text);
};
const tell = (text, { urgent = false } = {}) => {
  const from = /[\\/](?:core[\\/])?([\w-]+)\.mjs/.exec(new Error().stack.split('\n')[2] || '')?.[1] || '?'; // which stream, for the log
  const hush = urgent ? '' : hushReason();
  log(`tell from ${from}: ${hush ? `held (${hush})` : [(!away || urgent) && 'desktop', (away || urgent) && 'whatsapp'].filter(Boolean).join('+')}, ${text.length} chars`); // no content: mail text stays out of the log
  if (hush) { held.push(text); held.splice(0, held.length - 8); return; }
  deliver(text, urgent);
};
setInterval(() => { if (held.length && !hushReason()) { log(`tell: releasing ${held.length} held`); deliver(held.splice(0).join('\n\n'), false); } }, 60000);
// Ollie's voice yields to GPU jobs (persona falls back to the plain facts).
const voice = { chat: ollamaChat, busy: () => engine.gpuBusy() };
// Finished work: one line in Ollie's voice, the details, a next-step suggestion.
// scrub: applied to the model's line and next step when they come from untrusted text.
async function report(facts, { did, context, body = '', end = '', scrub = (x) => x }) {
  const line = scrub(await inVoice(facts, voice)) || facts;
  const next = scrub(await suggestNext({ did, context }, voice));
  tell([line, body, next && `Next: ${next}`, end].filter(Boolean).join('\n'));
}

// <protected hook-selftest>
// Self-test: the safety hook must deny a plain delete. If it can't even run, no agent starts.
const hook = spawnSync(process.execPath, [join(SCRIPTS, 'hooks', 'pretool.mjs'), DATA], { encoding: 'utf8', timeout: 20000, windowsHide: true,
  input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rm x' } }), env: { ...process.env, ...NODE_ENV } });
const hookOk = /"permissionDecision":"deny"/.test(hook.stdout || '');
const HOOK_ERR = `${NAME} safety hook self-test failed, so agents are off. See ${join(LOGS, 'ollie.log')}.`;
if (!hookOk) {
  log(`hook self-test failed: status ${hook.status} ${hook.error?.message || ''} ${String(hook.stderr || hook.stdout).slice(0, 500)}`);
  new Notification({ title: 'Ollie: agents disabled', body: HOOK_ERR }).show();
}
const refuseAgent = () => ({ pid: 0, on() {}, stop() {}, done: Promise.resolve({ result: HOOK_ERR, isError: true, costUsd: 0 }) });
// </protected hook-selftest>

// v2 shared hooks. Each stream fills its own fields in its marked region below; these defaults keep v1 behaviour.
const v2 = { commands: [], handlers: {}, tray: [], mood: () => 'content', nag: () => null, reaction: null };
// Local usage counts (pages, buttons, command verbs; never typed text): the idea scorecard and the monthly prune read them.
const usage = createUsage({ store });
v2.handlers.track = (kind, name) => { usage.track(kind, name); };
v2.handlers.getModels = () => ({ tiers: TIERS, local: LOCAL, recent: modelLog.recent(40), counts: modelLog.counts() });
// <protected stop-wiring>
// stopCheck(text) -> reply when text is the stop phrase (it pauses enforcement for 2 h), else ''. Wired here, never through a
// stream's hook, so a change to a stream can't switch it off. coach.mjs honours stop.active() and cancels a running focus block.
const stopCheck = (await import('./core/stop.mjs')).createStop({ store }).check;
// </protected stop-wiring>
// Background jobs report to their own stream (store 'missions' changes), not to the user.
const BACKGROUND_SOURCES = ['mind', 'scout', 'upgrade', 'idea']; // these report through their own stream (idea: the enforced scorecard), never raw agent text

// <models> which model runs what: Claude tiers per task (core/models.mjs), local Ollama for chat and glances; every pick is logged.
const modelLog = createModelLog({ log });
setOnLocal(({ model, purpose }) => modelLog.record({ model, label: `Local ${model}`, where: 'local', what: purpose, why: 'small and frequent: runs on this PC' }));
// </models>
// Smoke: no claude process ever starts; the job stays 'working' (a log line shows which stream asked).
const smokeAgent = () => { log('smoke: agent refused'); return { pid: 0, on() {}, stop() {}, done: new Promise(() => {}) }; };
const engine = createEngine({
  store, runAgent: SMOKE ? smokeAgent : hookOk ? runAgent : refuseAgent, planMission,
  pickModel: (t, m) => pickModel(t, m, { ...config.models.tiers, ...store.getSettings().modelTiers }),
  onModel: (e) => modelLog.record(e),
  background: BACKGROUND_SOURCES, // "continue" never resumes these jobs (the array grows below; the engine reads it live)
  agentFiles: { ...buildAgentFiles(DATA, SCRIPTS, { node: process.execPath, env: NODE_ENV }), binDir: join(SCRIPTS, 'bin'), env: NODE_ENV },
  notify: (summary, m) => BACKGROUND_SOURCES.includes(m.source) ? undefined : report(`Mission ${m.status}: ${m.text}`, { did: m.text, context: summary, body: summary })
    .catch((e) => log(`mission notify failed: ${e.message}`)),
});

// Claude Code Stop hook -> /event: report long turns (3 min+, once per session per 10 min, 6 an hour) with a next step.
// Agents hold the /event token too, so the transcript is treated as untrusted: it must be a fresh, real session file,
// not one of Ollie's own agents, and everything sent out goes through outLine (no links, no "pc allow" bait).
const watcher = createWatcher();
async function onSessionEvent({ session_id, transcript_path }) {
  if (typeof session_id !== 'string' || !/^[\w-]{8,100}$/.test(session_id)) return;
  if (basename(String(transcript_path)) !== `${session_id}.jsonl`) return log('event ignored: transcript name does not match the session');
  if (store.list('tasks').some((t) => t.sessionId === session_id)) return; // Ollie's own agents report as missions
  // Lexical check before any fs call: a UNC path would make Windows reach out over SMB.
  if (!/^[a-z]:[\\/]/i.test(String(transcript_path)) || !resolve(String(transcript_path)).toLowerCase().startsWith(PROJECTS_ROOT.toLowerCase() + sep)) return log('event ignored: transcript outside ~/.claude/projects');
  let turn;
  try {
    if (Date.now() - statSync(String(transcript_path)).mtimeMs > 120000) return log('event ignored: stale transcript');
    turn = readTurn(String(transcript_path));
  } catch (e) { log(`event ignored: ${e.message}`); return; }
  if (!watcher.shouldReport(session_id, turn)) return;
  const what = outLine(turn.title || turn.prompt).slice(0, 100) || 'background work';
  const mins = Math.round((turn.endedAt - turn.startedAt) / 60000);
  const facts = `Claude session finished after ${mins} min: ${what}`;
  // Transcript text only reaches local Ollama; suggestNext keeps the last 2000 chars, so trim the prompt first.
  await report(facts, { did: what, scrub: outLine,
    context: `Asked: ${(turn.prompt || '(woken by a background event)').slice(0, 500)}\nResult: ${turn.finalText.slice(-1400)}`,
    end: `Reply "pc resume ${session_id.slice(0, 8)}" to continue it.` });
}

const srv = await startServer({ engine, dataDir: DATA, getCtx,
  onEvent: (e) => onSessionEvent(e).catch((err) => log(`session event failed: ${err.message}`)) });
Object.assign(NODE_ENV, { OLLIE_PORT: String(srv.port), OLLIE_TOKEN: srv.token }); // same object the runner spreads into every agent's env
buildAgentFiles(DATA, SCRIPTS, { node: process.execPath, env: NODE_ENV }); // rewrite: the MCP config's env must carry the port+token too // before recover(): resumed agents' hooks need the new port
engine.recover();

// Cards made while away also go to WhatsApp (spec 7.3), and so do the ones already waiting when you leave.
const sendCard = (c) => waSend(`Card ${c.n} needs you: ${c.summary}\nReply: pc allow ${c.n} / pc deny ${c.n}`);
store.on('change', ({ coll, item }) => {
  if (coll === 'cards' && item.status === 'pending' && away) sendCard(item);
});

// ---- mail: refresh token DPAPI-encrypted on disk, access token in memory only ----
const TOKEN_FILE = join(DATA, 'mail-token.bin');
const mail = createMail({
  clientId: config.microsoft.clientId, tenant: config.microsoft.tenant, // '' -> startLogin explains how to register your own app
  loadToken: () => (existsSync(TOKEN_FILE) ? JSON.parse(safeStorage.decryptString(readFileSync(TOKEN_FILE))) : null),
  saveToken: (t) => {
    if (!t) return rmSync(TOKEN_FILE, { force: true });
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is not available, so the mail token was not saved');
    writeFileSync(TOKEN_FILE, safeStorage.encryptString(JSON.stringify(t)));
  },
});
const inbox = createInbox({ mail, store, chat: ollamaChat, tell });
const mailEnabled = () => config.features.mail && !!store.getSettings().mail?.enabled;
const pollMail = () => {
  if (!mailEnabled() || !existsSync(TOKEN_FILE) || engine.gpuBusy()) return; // GPU busy: next round
  inbox.poll().catch((e) => log(`mail poll failed: ${e.message}`));
};
setInterval(pollMail, 5 * 60000);
setTimeout(pollMail, 30000);
let mailLogin = null, mailError = '';

// One state for WhatsApp and the bar/dashboard, so "pc mail" numbers work for "draft <n>" from either.
const cmdState = {};
const runCommand = (cmd) => {
  // <protected stop-cmd>
  const stood = stopCheck(cmd);
  if (stood) return Promise.resolve(stood);
  // </protected stop-cmd>
  return handleCommand(cmd, { engine, store, sessions: listSessions, state: cmdState, mail: mailEnabled() ? inbox : undefined, extra: v2.commands })
    .catch((e) => { log(`command failed: ${e.stack || e}`); return `Sorry, that failed: ${e.message}`; }); // e.g. a draft while signed out
};
// Only the command form: "draft a plan for level 3" is a mission, not a mail draft.
const MAIL_CMD = /^\s*(?:mail\s*$|draft\s+\d{1,2}\s)/i;

// features.whatsapp: the first start shows a QR code to link this PC as a WhatsApp device; the link is kept in data\wa-auth.
if (!SMOKE && config.features.whatsapp) {
  const { startWhatsApp } = await import('./core/whatsapp.mjs');
  wa = startWhatsApp({ authDir: join(DATA, 'wa-auth'), log, onCommand: runCommand });
} else log('WhatsApp off (features.whatsapp)');

// ---- pet flags ----
let looking = false, launching = false, offer = '', offerAct = ''; // offerAct: what a click on the offer bubble does ('now': companion on Now)
const flash = (set, ms) => { set(true); setTimeout(() => set(false), ms); pushPet(); };
const hop = () => flash((v) => { launching = v; }, 2500);

const alarms = createAlarms({
  store,
  fire: (a) => {
    log(`Alarm: ${a.label}`);
    new Notification({ title: NAME, body: a.label }).show();
    hop();
    if (away) waSend(`⏰ ${a.label}`);
  },
});
alarms.start();

// ---- windows ----
const PRELOAD = join(SRC, 'preload.cjs');
const page = (name) => join(SRC, 'ui', name, 'index.html');
const webPreferences = { preload: PRELOAD, contextIsolation: true, sandbox: true };

const wa0 = screen.getPrimaryDisplay().workArea;
const saved = store.getSettings().petPos;
// A saved spot on a monitor that is gone would hide the pet: then use the default corner.
const petPos = saved && screen.getAllDisplays().some(({ workArea: w }) => saved.x >= w.x - 100 && saved.x < w.x + w.width - 100 && saved.y >= w.y - 100 && saved.y < w.y + w.height - 100)
  ? saved : { x: wa0.x + wa0.width - 220, y: wa0.y + wa0.height - 210 };
const pet = new BrowserWindow({ width: 200, height: 200, x: petPos.x, y: petPos.y,
  frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, hasShadow: false, show: false, webPreferences });
pet.setIgnoreMouseEvents(true, { forward: true });
pet.loadFile(page('pet'));
if (!SMOKE && config.pet.show) pet.once('ready-to-show', () => pet.showInactive());

const bar = new BrowserWindow({ width: 680, height: 470, x: Math.round(wa0.x + (wa0.width - 680) / 2), y: wa0.y + 120,
  frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, show: false, hasShadow: false, webPreferences });
bar.loadFile(page('bar'));
bar.on('blur', () => bar.hide());
// Companion panel: made hidden now so a click on the pet shows it at once (the hub window is built on demand and takes a second).
const COMP = { width: 400, height: 560 };
const companion = new BrowserWindow({ ...COMP, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, show: false, hasShadow: false, webPreferences });
companion.loadFile(page('companion'));
function toggleCompanion() {
  if (companion.isVisible()) return companion.hide();
  // Next to the pet, kept inside the pet's monitor.
  const p = pet.getBounds(), wa = screen.getDisplayMatching(p).workArea;
  const x = Math.min(Math.max(wa.x, p.x - COMP.width + 20), wa.x + wa.width - COMP.width);
  const y = Math.min(Math.max(wa.y, p.y + p.height - COMP.height), wa.y + wa.height - COMP.height);
  companion.setBounds({ x: Math.round(x), y: Math.round(y), ...COMP });
  companion.show(); companion.focus();
  v2.nudgeActed?.();
}
// Alt+F4 must not destroy the pet or bar for good (nothing recreates them, and the hotkey would then throw): hide instead.
let quitting = false;
app.on('before-quit', () => { quitting = true; });
for (const w of [pet, bar, companion]) {
  w.on('close', (e) => { if (!quitting) { e.preventDefault(); w.hide(); } });
  w.webContents.on('render-process-gone', (_e, d) => { log(`renderer gone (${d.reason}), reloading`); w.reload(); });
}
// The window the owner was in when the bar opened: shown as a chip, sent with a question only while the chip is on.
// A window matching blockApps (banks, password managers) is never kept or shown.
let barWindow = '';
function captureBarWindow() {
  barWindow = ''; bar.webContents.send('barContext', '');
  foregroundTitle({ skipPid: process.pid }).then((t) => {
    const block = store.getSettings().blockApps || [], low = String(t || '').toLowerCase();
    if (!t || !bar.isVisible() || block.some((b) => b && low.includes(String(b).toLowerCase()))) return;
    barWindow = String(t).slice(0, 200); bar.webContents.send('barContext', barWindow);
  }, () => {});
}
const toggleBar = () => { if (bar.isVisible()) bar.hide(); else { bar.show(); bar.focus(); captureBarWindow(); } };
if (!SMOKE && !globalShortcut.register(config.assistant.hotkey, toggleBar)) log(`Hotkey ${config.assistant.hotkey} is taken`);

let dash = null;
function showDashboard() {
  if (SMOKE) return log('smoke: dashboard not shown');
  if (!dash || dash.isDestroyed()) {
    dash = new BrowserWindow({ width: 1280, height: 800, title: NAME, backgroundColor: '#05080d', autoHideMenuBar: true, icon: join(SRC, 'ui', 'icon.png'), webPreferences });
    dash.loadFile(page('dashboard'));
  }
  dash.show(); dash.focus();
}
app.on('second-instance', showDashboard);
app.on('window-all-closed', () => {}); // the pet and tray keep Ollie alive

// ---- live state to the windows ----
let sys = { cpu: null, ram: null, gpu: null }, own = { vramMb: 0, ramMb: 0, names: [] };
let polling = false; // nvidia-smi can take seconds under load: never stack polls
const pollSys = () => { if (polling) return; polling = true;
  Promise.all([sysStats(), ownModels()]).then(([s, o]) => { own = o; sys = { ...s, ownMb: o.vramMb }; }).catch(() => {}).finally(() => { polling = false; }); };
pollSys(); setInterval(pollSys, 5000);

// ---- resource yield: heavy apps, games or low RAM -> no local models (they unload), no glances; missions keep going ----
const yielding = createYield();
setGate(() => (SMOKE ? 'smoke' : yielding.get().on ? yielding.get().reason : '')); // smoke: no local model loads
let checking = false;
async function checkYield() {
  if (checking) return; checking = true;
  try { await checkYieldOnce(); } catch (e) { log(`yield check failed: ${e.message}`); } finally { checking = false; }
}
async function checkYieldOnce() {
  const procs = await listProcesses().catch(() => []);
  const freeGb = os.freemem() / 2 ** 30 + own.ramMb / 1024; // Ollie's own models would be freed by yielding
  const games = [...config.yield.games, ...(store.getSettings().coach?.blockList || [])];
  const change = yielding.update(yieldReason({ procs, games: games.filter((g) => typeof g === 'string'), freeGb, gpuBusyByOthers: gpuLoaded(sys.gpu, sys.ownMb) }));
  if (change === 'start') { log(`yield: on (${yielding.get().reason}); unloading local models`); await unloadModels(); }
  if (change === 'end') { log('yield: off, local models allowed again'); v2.onBack?.('game'); }
  if (change) { buildTray(); broadcast(); }
  else if (yielding.get().on && own.names.length) await unloadModels(own.names); // something reloaded one: free it again
}
setTimeout(checkYield, 3000); setInterval(checkYield, 20000);

let lastPet = '';
function pushPet() {
  if (pet.isDestroyed()) return;
  const s = derivePetState({ tasks: store.list('tasks'), cards: store.list('cards'), missions: store.list('missions'),
    now: Date.now(), idleSec: powerMonitor.getSystemIdleTime(), looking, launching, mood: v2.mood(), nag: v2.nag(), reaction: v2.reaction, day: v2.petDay?.() });
  const p = { ...s, offer, offerAct: offer ? offerAct : '', paused };
  const msg = JSON.stringify(p);
  if (msg !== lastPet) { lastPet = msg; pet.webContents.send('petState', p); }
}
pet.webContents.on('did-finish-load', () => { lastPet = ''; pushPet(); });
setInterval(pushPet, 1000);

let changeTimer = null;
const broadcast = () => {
  clearTimeout(changeTimer); // store fires per patch; one render per burst is enough
  changeTimer = setTimeout(() => {
    for (const w of [dash, bar, companion]) if (w && !w.isDestroyed()) w.webContents.send('change');
    pushPet();
  }, 150);
};
store.on('change', broadcast);

// ---- presence: away = idle 10 min or locked ----
function checkPresence() {
  const now = locked || powerMonitor.getSystemIdleTime() >= AWAY_IDLE_SEC;
  if (now === away) return;
  away = now; log(`Away: ${away}`); broadcast();
  if (!away) v2.onBack?.('back');
  if (away) store.list('cards', (c) => c.status === 'pending').forEach(sendCard);
}
powerMonitor.on('lock-screen', () => { locked = true; checkPresence(); });
powerMonitor.on('unlock-screen', () => { locked = false; checkPresence(); });
setInterval(checkPresence, 15000);

// ---- vision ----
let lastOfferAt = 0;
async function captureScreen() {
  flash((v) => { looking = v; }, 3000); // eye icon shows while the glance is taken
  const d = screen.getPrimaryDisplay();
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1280, height: Math.round(1280 * d.size.height / d.size.width) } });
  const src = sources.find((s) => s.display_id === String(d.id)) || sources[0];
  return src?.thumbnail.toPNG().toString('base64');
}
const vision = createVision({
  capture: captureScreen,
  foregroundTitle,
  describe: describeImage,
  isPaused: () => paused || away || locked || yielding.get().on || engine.gpuBusy() || !store.getSettings().tools.screen,
  blockApps: () => store.getSettings().blockApps,
  onGlance: (line) => {
    if (!/error|exception|failed|crash|not responding/i.test(line) || Date.now() - lastOfferAt < 30 * 60000) return;
    lastOfferAt = Date.now();
    offer = 'Spotted an error on screen. Click me to open the hub.';
    pushPet();
    setTimeout(() => { offer = ''; pushPet(); }, 10000);
  },
});
if (config.features.vision) vision.start();

// ---- v2 streams (plan: docs/superpowers/plans/2026-12-16-ollie-autonomy.md) ----
// Each stream writes only between its own markers. Use `await import()` here, not a top-of-file import.
const v2deps = {
  store, engine, tell, waSend, log, chat: ollamaChat, say: (facts) => inVoice(facts, voice),
  isAway: () => away, isPaused: () => paused, idleSec: () => powerMonitor.getSystemIdleTime(), gpuBusy: () => engine.gpuBusy(),
  notify: (body) => new Notification({ title: NAME, body }).show(),
  petSay: (text, ms = 10000) => { offer = text; pushPet(); setTimeout(() => { if (offer === text) { offer = ''; pushPet(); } }, ms); },
  react: (kind, ms = 8000) => { if (store.getSettings().motivation?.reactions === false) return; // Coach > How Ollie motivates you
    v2.reaction = kind; pushPet(); setTimeout(() => { if (v2.reaction === kind) { v2.reaction = null; pushPet(); } }, ms); },
  showDashboard, broadcast, dataDir: DATA, logsDir: LOGS, srcDir: SRC,
};
// <visuals>
// Eyes follow the cursor: poll at 15 Hz, send only changes, only while tracking is on and the pet is shown.
{
  let lastCursor = '';
  setInterval(() => {
    if (pet.isDestroyed() || !pet.isVisible() || !store.getSettings().visuals?.trackCursor) return;
    const c = screen.getCursorScreenPoint(), b = pet.getBounds();
    const p = { x: c.x - b.x, y: c.y - b.y };
    const key = `${p.x},${p.y}`;
    if (key !== lastCursor) { lastCursor = key; pet.webContents.send('petCursor', p); }
  }, 66).unref();
}
// </visuals>
// <coach>
if (config.features.coach) {
  const { createCoach } = await import('./core/coach.mjs');
  // The 21:00 report also carries the day's task count (dayplan region below).
  const coach = v2.coach = createCoach({ ...v2deps, tell: (text, o) => tell(v2.days?.withReport(text) ?? text, o) });
  v2.nag = coach.nag;
  v2.commands.push(coach.command);
  Object.assign(v2.handlers, coach.handlers);
  v2.tray.push(...coach.tray);
  coach.start();
}
// </coach>
// <scout> features.scout: opportunity searches; outreach drafts wait in the outbox for the owner's approval
if (config.features.scout) {
  const { createOutbox } = await import('./core/outbox.mjs');
  const { createScout, rewriteDraft } = await import('./core/scout.mjs');
  mkdirSync(join(config.paths.projects, 'scout'), { recursive: true }); // the scout agent's cwd
  let sendMailer = null;
  // <protected outbox-send>
  // The only code that sends in the user's name; outbox.approve calls it after the exact text was approved.
  const senders = {
    async email(d) {
      if (store.getSettings().scout?.mailSend) {
        // A second client that asks for Mail.Send; it never deletes the shared token, so a refused scope can't sign mail out.
        sendMailer ??= createMail({ clientId: config.microsoft.clientId, tenant: config.microsoft.tenant, send: true,
          loadToken: () => (existsSync(TOKEN_FILE) ? JSON.parse(safeStorage.decryptString(readFileSync(TOKEN_FILE))) : null),
          saveToken: (t) => { if (t && safeStorage.isEncryptionAvailable()) writeFileSync(TOKEN_FILE, safeStorage.encryptString(JSON.stringify(t))); } });
        try { await sendMailer.sendMail({ to: d.to.email, subject: d.subject, body: d.text }); return 'sent'; }
        catch (e) { log(`sendMail failed, saving a draft instead: ${e.message}`); }
      }
      const { webLink } = await mail.createDraft({ to: d.to.email, subject: d.subject, body: d.text });
      const u = URL.canParse(webLink) && new URL(webLink); // the draft is saved either way; only open Outlook's own https page
      if (u && u.protocol === 'https:' && /^outlook\.(?:live|office|office365)\.com$/i.test(u.hostname)) await shell.openExternal(u.href);
      return 'saved_draft';
    },
    async linkedin(d) {
      clipboard.writeText(d.text);
      if (/^https:\/\/(www\.)?linkedin\.com\/in\/[\w-]+\/?$/.test(d.to.linkedin)) await shell.openExternal(d.to.linkedin);
      return 'copied';
    },
  };
  // </protected outbox-send>
  const outbox = createOutbox({ store, senders, rewrite: (text, how) => rewriteDraft(text, how, { chat: ollamaChat }) });
  const scout = v2.scout = createScout({ ...v2deps, outbox, coach: () => v2.coach, openUrl: (u) => shell.openExternal(u),
    onApplied: (o) => v2.coach?.completeByRef('opp:' + o.id) });
  v2.commands.push(scout.command);
  Object.assign(v2.handlers, scout.handlers);
  scout.start();
}
// </scout>
// <remote> The phone / second-computer web app (/app, core/remote-server.mjs): the same paths as the "pc" commands and the
// companion chat, nothing more. Loopback unless config remote.host names a LAN/VPN address; off this PC it is always TLS
// (clients pin the certificate fingerprint). Looked up per request: the day and level streams start after this block.
if (config.features.remote) {
  const { startRemoteServer, remoteToken, ensureTls } = await import('./core/remote-server.mjs');
  const { dayView, needsView, chatView, levelView } = await import('./core/remote.mjs');
  const host = config.remote.host || '127.0.0.1', port = config.remote.port;
  let tls = null;
  try { if (host !== '127.0.0.1') tls = ensureTls(join(DATA, 'remote-tls'), host); } catch (e) { log(`Remote app not started: no TLS cert (${e.message})`); }
  // null = that stream is off: the server answers 404.
  const remote = {
    day: () => (v2.days ? dayView(v2.handlers.getDayPlan()) : null),
    dayDo: (op, n) => { if (!v2.days) return null; v2.nudgeActed?.(); return v2.days.command.run(op, n === undefined ? '' : String(n)); },
    needs: () => needsView(store.list('cards'), store.list('tasks')),
    answer: (n, allow) => engine.answerCardByNumber(n, allow),
    chatLog: () => chatView([...store.list('chats'), ...mailChats]),
    chat: (text) => chat(text),
    level: () => (v2.levels ? levelView(v2.levels.summary()) : null),
  };
  let up = false;
  if (host === '127.0.0.1' || tls) startRemoteServer({ remote, token: remoteToken(DATA), host, port: SMOKE ? 0 : port, tls, log })
    .then((s) => { up = true; log(`Remote app on ${s.scheme}://${s.host}:${s.port}${tls ? ` (cert SHA-256 ${tls.fingerprint256})` : ''}`); }, (e) => log(`Remote app not started: ${e.message}`));
  // Settings > Phone and Mac. The token only ever goes to the clipboard, never into the hub's markup.
  // remote.publicUrl: a trusted https name in front of this server, shown instead of the LAN address.
  const publicUrl = /^https:\/\/[^\s/]+/.exec(config.remote.publicUrl || '')?.[0] || '';
  Object.assign(v2.handlers, {
    getRemote: () => ({ url: publicUrl ? `${publicUrl}/app` : `${tls ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}/app`, fingerprint: tls?.fingerprint256 || '', lan: host !== '127.0.0.1', public: !!publicUrl, running: up }),
    copyRemoteToken: () => { clipboard.writeText(remoteToken(DATA)); return 'Token copied. Paste it into the app on your phone or other computer, then clear the clipboard.'; },
  });
}
// </remote>
// <dayplan> Daily tasks toward the year's goals (core/dayplan.mjs plans, core/days.mjs runs the day). The only LLM use is the
// goal backlog: a lean job with no tools (models.backlog). The Outlook calendar (features.calendar) is read-only with its own token.
if (config.features.dayplan) {
  const { createDays } = await import('./core/days.mjs');
  const { createCalendar } = await import('./core/calendar.mjs');
  const NO_TOOL_LIMITS = { level: 'watch', tools: ['__no_tools__'] }; // the guard refuses every tool call
  BACKGROUND_SOURCES.push('dayplan'); // backlog replies are parsed by days.mjs, never shown as agent text
  const NO_TOOLS = ['--disallowedTools', 'Bash,PowerShell,Write,Edit,NotebookEdit,WebFetch,WebSearch,Read,Glob,Grep,Task,Agent,TodoWrite', '--strict-mcp-config', '--setting-sources', 'project'];
  const ENDED = ['done', 'failed', 'stopped'];
  const cwd = join(DATA, 'dayplan'); mkdirSync(cwd, { recursive: true }); // empty folder: the job has nothing to read
  const ask = (prompt, { kind, model = config.models.backlog }) => new Promise((ok, fail) => {
    const id = engine.runJob(prompt, 'dayplan', { title: `Day plan: ${kind}`, cwd, extraArgs: ['--model', model, ...NO_TOOLS], limits: NO_TOOL_LIMITS });
    const done = ({ coll, item }) => {
      if (coll !== 'missions' || item.id !== id || !ENDED.includes(item.status)) return;
      clearTimeout(timer); store.off('change', done);
      if (item.status === 'done') ok(store.list('tasks', (t) => t.missionId === id)[0]?.result ?? ''); else fail(new Error(`backlog job ${item.status}`));
    };
    const timer = setTimeout(() => { store.off('change', done); fail(new Error('backlog job timed out')); }, 180000);
    store.on('change', done);
  });
  // Refresh token DPAPI-encrypted on disk like the mail token, in its own file.
  const CAL_FILE = join(DATA, 'calendar-token.bin');
  const calendar = !config.features.calendar ? null : createCalendar({
    clientId: config.microsoft.clientId, tenant: config.microsoft.tenant,
    loadToken: () => (existsSync(CAL_FILE) ? JSON.parse(safeStorage.decryptString(readFileSync(CAL_FILE))) : null),
    saveToken: (t) => {
      if (!t) return rmSync(CAL_FILE, { force: true });
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is not available, so the calendar token was not saved');
      writeFileSync(CAL_FILE, safeStorage.encryptString(JSON.stringify(t)));
    },
  });
  const days = v2.days = createDays({ store, ask, tell, log, coach: () => v2.coach, calendar });
  v2.commands.push(days.command);
  let calLogin = null, calError = '';
  Object.assign(v2.handlers, days.handlers, {
    getDayPlan: () => ({ ...days.handlers.getDayPlan(), calendarState: { signedIn: existsSync(CAL_FILE), login: calLogin, error: calError } }),
    calendarSignIn: async () => {
      if (calLogin) return;
      if (!calendar) { calError = 'The calendar is off: set features.calendar and microsoft.clientId in config.json.'; return broadcast(); }
      calError = '';
      try {
        const l = await calendar.startLogin();
        const u = new URL(l.verificationUri);
        if (u.protocol !== 'https:' || !/(?:^|\.)microsoft(?:online)?\.com$/i.test(u.hostname)) throw new Error(`Unexpected sign-in link: ${u.href}`);
        calLogin = { userCode: String(l.userCode), verificationUri: u.href };
        clipboard.writeText(calLogin.userCode);
        await shell.openExternal(u.href);
        l.done.then(() => { calLogin = null; days.refreshEvents(true).finally(broadcast); }, (e) => { calLogin = null; calError = e.message; broadcast(); });
      } catch (e) { calError = e.message; }
      broadcast();
    },
    calendarSignOut: async () => { await calendar?.logout(); await days.refreshEvents(true); broadcast(); },
  });
  days.start();
}
// </dayplan>
// <nudge> Ollie speaks up when the owner sits down or a game closes: a pet bubble with the next task, never a window.
// core/nudge.mjs decides; the history is the 'nudges' store (counts only, no content), which the experiment log reads too.
if (config.features.nudges && v2.days) {
  const { shouldNudge, nudgeLine, planDue, IGNORED_AFTER } = await import('./core/nudge.mjs');
  const { dayKey } = await import('./core/dayplan.mjs');
  const { fullScreenBusy } = await import('./core/vision.mjs');
  const history = () => store.list('nudges').slice(-20);
  const todayTasks = () => store.list('days', (d) => d.date === dayKey(Date.now()))[0]?.tasks || [];
  v2.petDay = () => { const t = todayTasks(); return { done: t.filter((x) => x.status === 'done').length, total: t.length, top: t.find((x) => x.status === 'open')?.title || '', level: v2.petLevel?.() || 0 }; };
  // The companion opened or a task touched within 10 min: that nudge was not ignored.
  v2.nudgeActed = () => { const n = history().at(-1); if (n && !n.acted && Date.now() - n.at < IGNORED_AFTER) store.patch('nudges', n.id, { acted: true }); };
  const dayAction = v2.handlers.dayAction;
  v2.handlers.dayAction = (...a) => { v2.nudgeActed(); return dayAction(...a); };
  v2.onBack = async (kind) => {
    try {
      const t = Date.now(), c = store.getSettings().coach ?? {};
      if (paused || t < (c.stopUntil || 0)) return log(`nudge ${kind}: ${paused ? 'paused' : 'stood down'}`); // pause and the stop phrase silence nudges too
      if (store.getSettings().motivation?.nudges === false) return log(`nudge ${kind}: switched off`);
      const focus = store.list('focus', (f) => f.status === 'active' && t < f.endAt).length > 0;
      const facts = { now: t, kind, history: history(), quietHours: c.quietHours || [23, 7], gaming: yielding.get().on, focus };
      let r = shouldNudge(facts);
      if (r.ok) r = shouldNudge({ ...facts, fullscreen: await fullScreenBusy().catch(() => false) }); // PowerShell only when it could nudge
      const text = r.ok ? nudgeLine(todayTasks()) : '';
      log(`nudge ${kind}: ${r.ok && !text ? 'no open tasks' : r.reason}`); // no content
      if (!text) return;
      store.put('nudges', { at: t, kind, acted: false });
      store.trim('nudges', 500);
      offer = text; offerAct = 'now'; pushPet();
      setTimeout(() => { if (offer === text) { offer = ''; offerAct = ''; pushPet(); } }, 90000);
    } catch (e) { log(`nudge failed: ${e.message}`); }
  };
  // The morning plan ("pc when 10:00"): one bubble at that time, or a message when away, through the same gate (kind 'plan').
  // Gaming, focus or full screen wait (up to 2 h); the day's cap or ignored nudges drop it. Closing that task within 10 min = acted.
  const planTick = async () => {
    try {
      const t = Date.now(), st = store.getSettings(), c = st.coach ?? {}, d = store.list('days', (x) => x.date === dayKey(t))[0];
      const n = history().at(-1);
      if (n?.kind === 'plan' && !n.acted && t - n.at < IGNORED_AFTER && d?.tasks.find((x) => x.id === d.plan?.sentTask)?.status !== 'open') store.patch('nudges', n.id, { acted: true });
      const due = planDue(d, t);
      if (!due || paused || t < (c.stopUntil || 0) || st.motivation?.plan === false) return;
      const focus = store.list('focus', (f) => f.status === 'active' && t < f.endAt).length > 0;
      const facts = { now: t, kind: 'plan', history: history(), quietHours: c.quietHours || [23, 7], gaming: !away && yielding.get().on, focus };
      let r = shouldNudge(facts);
      if (r.ok && !away) r = shouldNudge({ ...facts, fullscreen: await fullScreenBusy().catch(() => false) });
      if (!r.ok && !['cap', 'ignored'].includes(r.reason)) return; // waits for the game, focus block or full screen to end
      store.patch('days', d.id, { plan: { ...d.plan, sent: t, sentTask: due.task.id } });
      log(`nudge plan: ${r.ok ? (away ? 'message' : 'ok') : r.reason}`); // no content
      if (!r.ok) return;
      store.put('nudges', { at: t, kind: 'plan', acted: false });
      store.trim('nudges', 500);
      if (away) return tell(due.line);
      offer = due.line; offerAct = 'now'; pushPet();
      setTimeout(() => { if (offer === due.line) { offer = ''; offerAct = ''; pushPet(); } }, 5 * 60000);
    } catch (e) { log(`plan nudge failed: ${e.message}`); }
  };
  setInterval(planTick, 60000).unref?.();
}
// </nudge>
// <levels> Level, XP, Rank and claims (core/levels.mjs derives, core/claims.mjs keeps the claims). A level-up is one proud
// slime reaction, never a window. Recomputed only when a store it reads changes, not on every pet tick.
if (config.features.levels) {
  const { createClaims } = await import('./core/claims.mjs');
  const { motivationOn } = await import('./core/levels.mjs');
  const { verifyClaim } = await import('./core/verify.mjs');
  // Public APIs only (cve.org, GitHub, doi.org), no token. The owner: settings.owner { github, name }, else the gh login.
  const owner = async () => { const o = store.getSettings().owner || {}; return { github: o.github || (await v2.github?.status().catch(() => null))?.account || '', name: o.name || '' }; };
  const verify = async (c) => verifyClaim(c, { fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(15000) }), owner: await owner() });
  const levels = v2.levels = createClaims({ store, log, verify });
  v2.commands.push(levels.command);
  Object.assign(v2.handlers, levels.handlers);
  const READS = new Set(['days', 'backlog', 'commitments', 'focus', 'claims', 'goals', 'settings']);
  let level = 0;
  const recompute = () => {
    try {
      const n = levels.summary().level;
      if (level && n > level && motivationOn(store.getSettings(), 'xp')) v2deps.react('proud'); // the first compute is the baseline
      level = n;
    } catch (e) { log(`level compute failed: ${e.message}`); }
  };
  recompute();
  store.on('change', ({ coll }) => { if (READS.has(coll)) recompute(); });
  v2.petLevel = () => (motivationOn(store.getSettings(), 'xp') ? level : 0);
  setTimeout(() => levels.start(), SMOKE ? 2000 : 60000).unref?.(); // after the gh link (owner login) is up; then once a day
}
// </levels>
// <closeout> The evening close-out (core/closeout.mjs): at the coach's report hour one pet bubble with the day's count, XP,
// streak and tomorrow's first task; away -> the same line through tell (WhatsApp). Once a day ('closeouts' store, no content).
if (config.features.closeout && v2.days && v2.levels) {
  const { closeoutDue, closeoutLine, xpToday, reviewDue, reviewLines } = await import('./core/closeout.mjs');
  const { motivationOn } = await import('./core/levels.mjs');
  const { levelInputs } = await import('./core/claims.mjs');
  const { dayKey } = await import('./core/dayplan.mjs');
  const check = () => {
    try {
      const st = store.getSettings(), c = st.coach ?? {}, t = Date.now();
      if (!motivationOn(st, 'closeout') || !v2.days || !v2.levels || t < (c.stopUntil || 0)) return;
      const via = closeoutDue({ now: t, reportHour: c.dailyReportHour ?? 21, quietHours: c.quietHours || [23, 7], lastDate: store.list('closeouts').at(-1)?.date,
        away, gaming: yielding.get().on, paused });
      if (!via) return;
      const s = v2.levels.summary();
      const line = closeoutLine({ tasks: store.list('days', (d) => d.date === dayKey(t))[0]?.tasks || [],
        xp: xpToday(levelInputs(store), { now: t, quietHours: c.quietHours || [23, 7] }),
        week: s.week, tomorrow: v2.days.week()[1]?.top || '', show: { xp: motivationOn(st, 'xp'), streak: motivationOn(st, 'streak') } });
      store.put('closeouts', { date: dayKey(t), at: t, via });
      store.trim('closeouts', 60);
      log(`closeout: ${via}`); // no content
      if (via === 'tell') return tell(line);
      offer = line; offerAct = 'now'; pushPet();
      setTimeout(() => { if (offer === line) { offer = ''; offerAct = ''; pushPet(); } }, 5 * 60000);
    } catch (e) { log(`closeout failed: ${e.message}`); }
  };
  // The Sunday review: same rules, once a week ('reviews' store), after the close-out's bubble has gone. At the PC the full
  // review goes into the chat thread and the bubble opens it, so "pc next <text>" can be answered right there.
  const review = () => {
    try {
      const st = store.getSettings(), c = st.coach ?? {}, t = Date.now();
      if (!motivationOn(st, 'review') || !v2.levels || t < (c.stopUntil || 0) || (offer && !away)) return;
      const via = reviewDue({ now: t, reportHour: c.dailyReportHour ?? 21, quietHours: c.quietHours || [23, 7],
        lastDate: store.list('reviews', (r) => r.via !== 'reply').at(-1)?.date, away, gaming: yielding.get().on, paused });
      if (!via) return;
      const lines = reviewLines(levelInputs(store), { now: t, quietHours: c.quietHours || [23, 7],
        show: { xp: motivationOn(st, 'xp'), bosses: motivationOn(st, 'bosses') } });
      store.put('reviews', { date: dayKey(t), at: t, via });
      store.trim('reviews', 60);
      log(`review: ${via}`); // no content
      if (via === 'tell') return tell(lines.join('\n'));
      chatRow('ollie', lines.join('\n'));
      offer = `${lines[0]} Click for the full review.`; offerAct = 'chat'; pushPet();
      const shown = offer;
      setTimeout(() => { if (offer === shown) { offer = ''; offerAct = ''; pushPet(); } }, 10 * 60000);
    } catch (e) { log(`review failed: ${e.message}`); }
  };
  setInterval(() => { check(); review(); }, 60000).unref?.();
}
// </closeout>
// <fleet> (before upgrade: an install is published from upgrade.start())
if (config.features.fleet) {
  const { createFleet } = await import('./core/fleet.mjs');
  const KEY_FILE = join(DATA, 'fleet-key.bin'); // DPAPI-encrypted like the mail token; data/ is denied to agents by guard
  v2.fleet = createFleet({
    ...v2deps,
    git: (args) => new Promise((ok, fail) => execFile('git', ['-C', config.paths.repo, ...args],
      { encoding: 'buffer', windowsHide: true, timeout: 60000, maxBuffer: 64 * 2 ** 20 }, (e, out) => (e ? fail(e) : ok(out)))),
    loadKey: () => (existsSync(KEY_FILE) ? JSON.parse(safeStorage.decryptString(readFileSync(KEY_FILE))) : null),
    saveKey: (k) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is not available, so the fleet key was not saved');
      writeFileSync(KEY_FILE, safeStorage.encryptString(JSON.stringify(k)));
    },
  });
  Object.assign(v2.handlers, v2.fleet.handlers);
  v2.fleet.start().catch((e) => log(`fleet start failed: ${e.message}`)); // the hub listens only when fleet.enabled
}
// </fleet>
// <upgrade>
{
  // <protected upgrade-gate>
  // The whole wiring: the card, the core check, Ollie's own test run, the clean build and the install. An upgrade that rewires
  // any of it could go live with failing tests or a changed core.
  const { createUpgrade } = await import('./core/upgrade.mjs');
  const { spawn } = await import('node:child_process');
  const { copyFileSync, readdirSync } = await import('node:fs');
  const run = (file, args, opts = {}) => new Promise((res, rej) => execFile(file, args, { windowsHide: true, timeout: 120000, maxBuffer: 32 << 20, ...opts },
    (e, out, err) => (e ? rej(Object.assign(e, { message: `${e.message} ${String(err).slice(0, 500)}` })) : res(`${out}${err}`))));
  // From the installed app, which agents can't write. Without it every upgrade counts as a protected-core change (asks 'core').
  let liveManifest = {};
  try { liveManifest = JSON.parse(readFileSync(join(SRC, 'core', 'protected-core.json'), 'utf8')); } catch (e) { log(`upgrade: no protected-core manifest: ${e.message}`); }
  // Upgrade tests are agent-written code: they never get the core's port and token.
  const testEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  for (const k of ['OLLIE_TOKEN', 'OLLIE_PORT', 'OLLIE_AGENT']) delete testEnv[k];
  const INSTALL_DIR = join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollie');
  const npm = (cmd, dir, timeout) => run('cmd.exe', ['/d', '/s', '/c', cmd], { cwd: dir, timeout });
  const upgrade = createUpgrade({ store, engine, tell, log, liveManifest, repoRoot: config.paths.repo, logsDir: LOGS, dataDir: DATA,
    // The worktree is agent-written: never let its config run hooks or an fsmonitor program inside Ollie.
    git: (args, cwd) => run('git', ['-c', 'core.hooksPath=NUL', '-c', 'core.fsmonitor=false', ...args], { cwd }),
    // The worktree's own node_modules from the lockfile: never a link the agent could write through into the live repo.
    prepare: (dir) => npm('npm ci --omit=dev --no-audit --no-fund', dir, 900000),
    // Any non-zero exit fails the run, whatever the output says.
    runTests: (dir) => new Promise((res) => execFile(process.execPath, ['--test', 'core/*.test.mjs', 'hooks/*.test.mjs'],
      { cwd: dir, env: testEnv, windowsHide: true, timeout: 600000, maxBuffer: 32 << 20 }, (e, out, err) => res({ out: `${out}${err}`, code: e ? 1 : 0 }))),
    // dir is a clean checkout of the commit (upgrade.mjs makes it under data\, which agents can't reach).
    build: async (dir, commit) => {
      await npm('npm ci --no-audit --no-fund', dir, 1800000);
      await npm('npm run dist', dir, 1800000);
      const exe = readdirSync(join(dir, 'dist')).filter((f) => /\.exe$/i.test(f)).map((f) => join(dir, 'dist', f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
      if (!exe) throw new Error('no installer in dist');
      // Kept in data\ (agents can't reach it), so a rollback never installs a swapped file.
      mkdirSync(join(DATA, 'installers'), { recursive: true });
      const kept = join(DATA, 'installers', `Ollie-${String(commit).slice(0, 12)}.exe`);
      copyFileSync(exe, kept);
      return kept;
    },
    install: async (file) => {
      // lock-ollie.ps1 makes the app folder read-only for this account: probe first, so the user gets the unlock steps (EPERM).
      if (existsSync(INSTALL_DIR)) { const probe = join(INSTALL_DIR, '.ollie-write-test'); writeFileSync(probe, ''); rmSync(probe, { force: true }); }
      // Silent per-user NSIS, never elevated (no runas, no -Verb). Detached: the installer closes Ollie and must outlive it.
      await new Promise((res, rej) => spawn(file, ['/S'], { detached: true, windowsHide: true, stdio: 'ignore' })
        .on('error', rej).on('exit', (code) => (code ? rej(new Error(`installer exit code ${code}`)) : res())));
    },
    onInstalled: (commit) => { Promise.resolve(v2.fleet?.publish(commit)).catch((e) => log(`fleet publish failed: ${e.message}`)); },
  });
  // Crash triage reads these lines. Then exit non-zero: Electron's default handler would show a dialog and keep a half-dead
  // Ollie running, which the watchdog never restarts. Exit code 2 makes the watchdog restart it in 15 s.
  const onUncaught = (e) => { log(`uncaught: ${e?.stack || e}`); app.exit(2); };
  process.on('uncaughtException', onUncaught);
  v2.upgrade = upgrade;
  v2.commands.push(upgrade.command);
  Object.assign(v2.handlers, upgrade.handlers);
  if (config.features.upgrade && store.getSettings().upgrade?.enabled) upgrade.start(); // start() is the boot marker: it counts this boot for the auto-rollback check
  // </protected upgrade-gate>
}
// </upgrade>
// <ideas> the user's ideas, judged on a fixed scorecard against capacity and usage; nothing builds until approved
{
  const { createIdeas } = await import('./core/ideas.mjs');
  if (config.features.ideas && v2.upgrade) {
    const ideas = createIdeas({ store, engine, upgrade: v2.upgrade, usage, tell, log, repoRoot: config.paths.repo });
    v2.ideas = ideas;
    v2.commands.push(ideas.command);
    Object.assign(v2.handlers, ideas.handlers);
    ideas.start();
  }
}
// </ideas>
// <github> gh with execFile (never a shell): the user's own gh login, no token in Ollie
if (config.features.github) {
  const { createGithub } = await import('./core/github.mjs');
  const exec = (file, args) => new Promise((res, rej) => execFile(file, args, { windowsHide: true, timeout: 60000, maxBuffer: 16 << 20 },
    (e, out, err) => (e ? rej(e) : res(`${out}${err}`))));
  const github = v2.github = createGithub({ exec, store, engine, tell, log, open: (u) => shell.openExternal(u) });
  v2.commands.push(github.command);
  Object.assign(v2.handlers, github.handlers);
}
// </github>
// <projects> read-only project scan, per-project chat knowledge, open folder / GitHub / resume a Claude Code session
if (config.features.projects) {
  const { createProjects } = await import('./core/projects.mjs');
  // wt treats ";" as a command separator, so a cwd holding one is refused rather than quoted.
  const runTerminal = (cwd, id) => new Promise((ok, fail) => {
    if (/[;"]/.test(cwd) || !existsSync(cwd)) return fail(new Error(`Folder not usable: ${cwd}`));
    execFile('wt.exe', ['-w', 'new', 'new-tab', '-d', cwd, 'claude', '--resume', id], (e) => (e ? fail(e) : ok()));
  });
  const projects = v2.projects = createProjects({ store, log, runTerminal,
    openPath: (p) => shell.openPath(p),
    openUrl: (u) => (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(u) ? shell.openExternal(u) : Promise.reject(new Error('Not a GitHub URL'))) });
  Object.assign(v2.handlers, projects.handlers);
}
// </projects>
// identity.md with {{name}} and {{mission}} filled from config (assistant.name, assistant.mission).
const identityText = () => readFileSync(join(SRC, 'core', 'identity.md'), 'utf8').replaceAll('{{name}}', NAME).replaceAll('{{mission}}', config.assistant.mission);
// <mind> (last: it calls coach, scout and upgrade)
if (config.features.mind) {
  const { createMind } = await import('./core/mind.mjs');
  // createMind has no-op defaults for a stream that is off or missing (undefined -> default).
  const mind = createMind({ ...v2deps, coach: v2.coach, scout: v2.scout, upgrade: v2.upgrade,
    identity: identityText(),
    canThink: () => !engine.gpuBusy() && !paused && !yielding.get().on && !(sys.cpu > 85) && !gpuLoaded(sys.gpu, sys.ownMb) });
  v2.mind = mind;
  v2.mood = mind.mood;
  v2.commands.push(mind.command);
  Object.assign(v2.handlers, mind.handlers);
  mind.start();
}
// </mind>
// <knows> "What Ollie knows" (core/knows.mjs): every remembered fact with its source, Forget/Edit through the owning module,
// and the owner profile (settings.owner, read by the level checks above). Spec 2026-12-21-what-ollie-knows.md.
{
  const { createKnows } = await import('./core/knows.mjs');
  const knows = createKnows({ store, mind: () => v2.mind, goalSave: (g) => v2.handlers.goalSave(g),
    identity: identityText,
    ghLogin: async () => (await v2.github?.status())?.account || '' });
  v2.commands.push(knows.command);
  Object.assign(v2.handlers, knows.handlers);
}
// </knows>
// <plugins> features added by the user (<config dir>\plugins\<name>\index.mjs) and bundled ones (src\plugins): core/plugins.mjs.
// Last, so a plugin verb never shadows a stream's; the v1 verbs (stop, allow, deny...) always run first in commands.mjs.
if (config.features.plugins) {
  const plugins = await loadPlugins({ dirs: [join(SRC, 'plugins'), config.paths.plugins], disabled: config.plugins.disabled, settings: config,
    base: { say: (t) => tell(t), notify: v2deps.notify, log } });
  v2.commands.push(plugins.command);
  v2.handlers.getPlugins = () => plugins.list.map(({ name, description, commands, error }) => ({ name, description, commands, error }));
  log(`plugins: ${plugins.list.filter((p) => !p.error).map((p) => p.name).join(', ') || 'none'}`);
}
// </plugins>

// ---- actions ----
// <projects> each row belongs to the chat's current project (none = General); extra carries a reply's knowledge sources
function chatRow(role, text, missionId, extra = {}) { return store.put('chats', { role, text, at: Date.now(), missionId, project: v2.projects?.current() || undefined, ...extra }); }
// </projects>

function startMission(text, source) {
  const id = engine.submit(text, source);
  chatRow('user', text, id);
  return id;
}

async function runResult(r) {
  if (!r) return;
  const p = r.payload ?? {};
  // <protected stop-bar>
  const stood = r.kind === 'mission' && stopCheck(p.text);
  if (stood) return void new Notification({ title: NAME, body: stood }).show();
  // </protected stop-bar>
  if (r.kind === 'calc') clipboard.writeText(String(p.value));
  else if (r.kind === 'alarm') alarms.add(p.at, p.label);
  else if (r.kind === 'mission' && MAIL_CMD.test(p.text)) { const { reply } = await chat(p.text); new Notification({ title: NAME, body: reply }).show(); }
  else if (r.kind === 'mission') {
    const ext = pcCommand(p.text) && await runExtra(pcCommand(p.text), v2.commands);
    if (ext) new Notification({ title: NAME, body: ext }).show(); else startMission(p.text, 'bar');
  }
  else if (r.kind === 'app' && !p.path && p.aumid) { hop(); execFile('explorer.exe', [`shell:AppsFolder\\${p.aumid}`], () => {}); }
  else if (p.path) { hop(); const err = await shell.openPath(p.path); if (err) log(`open failed: ${p.path}: ${err}`); }
}

// Mail command chats stay in memory: chats.json is agent-readable and these replies hold subjects and summaries.
const mailChats = [];
async function chat(text) {
  // <protected stop-chat>
  const stood = stopCheck(text);
  if (stood) return { reply: stood };
  // </protected stop-chat>
  // "mail" / "draft <n> ..." are the WhatsApp mail commands; never a mission (mail text must not reach an agent).
  if (MAIL_CMD.test(text)) {
    const reply = await runCommand(text);
    const at = Date.now();
    mailChats.push({ id: `mail-${at}-u`, role: 'user', text, at }, { id: `mail-${at}-o`, role: 'ollie', text: reply, at: at + 1 });
    mailChats.splice(0, mailChats.length - 40);
    broadcast();
    return { reply };
  }
  // Optional 2nd argument { source, window } (the line above the protected region must stay as it is): who started a mission
  // ('chat', 'bar') and the quick bar's active-window chip, added as context to a reply or mission, never to a command.
  const { source = 'chat', window = '' } = arguments[1] || {};
  const user = chatRow('user', text);
  const say = (reply, missionId, extra) => { chatRow('ollie', reply, missionId, extra); return { reply, missionId }; };
  // Stream verbs only with the "pc " prefix: "wish me luck" is a chat, not an upgrade build.
  const ext = pcCommand(text) && await runExtra(pcCommand(text), v2.commands);
  if (ext) { usage.track('cmd', pcCommand(text).split(/\s+/)[0]); return say(ext); }
  const idea = /^\s*(?:ollie[,:]?\s*)?idea:\s*(.+)$/is.exec(text);
  if (idea && v2.ideas) { usage.track('chat', 'idea'); const w = v2.ideas.intake(idea[1].trim(), 'chat'); return say(w ? `Idea ${w.n} noted. I'll judge it against your goals, capacity and usage, then ask you.` : 'That idea is already open.'); }
  if (/^(more|continue)\b/i.test(text)) {
    const id = engine.continueLast(text);
    store.patch('chats', user.id, { missionId: id });
    return say('Continuing the last mission.', id);
  }
  const r = await routeChat(text, { gpuBusy: engine.gpuBusy() });
  usage.track('chat', r.type);
  if (r.type === 'calc') return say(`= ${r.value}`);
  if (r.type === 'alarm') { alarms.add(r.at, r.label); return say(`Alarm set: ${r.label} at ${r.at.toLocaleString()}`); }
  if (r.type === 'open') {
    const hit = (await search(r.query)).find((x) => ['app', 'file', 'folder'].includes(x.kind));
    if (!hit) return say(`I couldn't find "${r.query}".`);
    await runResult(hit);
    return say(`Opening ${hit.title}.`);
  }
  if (r.type === 'chat') {
    // <projects> this project's knowledge first, other projects only when relevant, labelled by source
    const kn = await v2.projects?.contextFor(text).catch(() => null);
    const ctx = [kn?.context, window && `The owner is looking at a window titled "${window}".`].filter(Boolean).join('\n\n');
    const reply = await chatReply(text, ctx).catch(() => null);
    if (reply) return say(reply, undefined, kn?.sources?.length ? { sources: kn.sources } : {});
    // </projects>
  }
  const id = engine.submit(window ? `${text}\n\n(Active window: ${window})` : text, source);
  store.patch('chats', user.id, { missionId: id });
  return say('On it. Mission started; tasks will show on the board.', id);
}
// ---- Look (core/look.mjs): a question about the window behind the bar, answered by Claude from one screenshot ----
// The image goes to %TEMP%, not DATA: the guard keeps every agent tool, Read included, out of Ollie's data folder.
BACKGROUND_SOURCES.push('look'); // the answer shows in the bar only: no mission toast, no WhatsApp, not in chats.json
const fitPng = (img) => { const s = img.getSize(), f = fitSize(s.width, s.height); return (f.width === s.width && f.height === s.height ? img : img.resize(f)).toPNG(); };
async function captureWindow(win) {
  flash((v) => { looking = v; }, 3000); // the pet's eye shows while the picture is taken
  const own = new Set(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()));
  const src = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: LOOK_MAX, height: LOOK_MAX } }))
    .find((s) => s.id.split(':')[1] === String(win.hwnd));
  if (src && own.has(src.id)) return null; // never one of Ollie's own windows
  // That window's own source only: no screen-crop fallback, which could catch other (blocked) windows lying on top of it.
  return src && !src.thumbnail.isEmpty() ? fitPng(src.thumbnail) : null;
}
// One Claude job, its only tool Read on the one image (lookArgs + LOOK_LIMITS); resolves with its answer (core/look.mjs lookJob).
const lookAsk = lookJob({ engine, store });
const look = createLook({ dir: join(os.tmpdir(), 'ollie-look'), settings: () => store.getSettings(), log, ask: lookAsk, capture: captureWindow,
  state: () => ({ paused, stoodDown: Date.now() < (store.getSettings().coach?.stopUntil || 0), yielding: yielding.get() }),
  foreground: () => foregroundWindow({ skipPid: process.pid }) });

// The quick bar's questions: answered in the bar (no toast), same thread as Chat. started: the mission's text, if one began.
// Look questions ("pc look ...", "... on my screen") are answered in the bar only, and only while the window chip is on.
async function barAsk(text, withWindow) {
  const t = String(text ?? '');
  const q = lookQuestion(t);
  if (q !== null && !config.features.look) return { reply: stopCheck(t) || 'Look is off (features.look in config.json).', started: '' };
  if (q !== null) return { reply: stopCheck(t) || (barWindow && !withWindow ? "The window chip is off, so I won't look." : await look(q)), started: '' };
  const r = await chat(t, { source: 'bar', window: withWindow ? barWindow : '' });
  return { reply: r.reply, started: r.missionId ? t.slice(0, 80) : '' };
}

// Pause all: no screen glances and no new tasks; running agents finish (Stop all ends them).
let petHideTimer = null;
function setPaused(v) { paused = v; if (v) engine.pause(); else engine.resume(); log(`Paused: ${paused}`); buildTray(); broadcast(); }
function petAction(a) {
  if (a === 'dashboard') { companion.hide(); showDashboard(); }
  else if (a === 'companion') toggleCompanion();
  else if (a === 'now' || a === 'chat') { if (!companion.isVisible()) toggleCompanion(); companion.webContents.send('companionTab', a); } // pet double-click, nudge bubble; bar "Open in chat"
  else if (a === 'stopAll') engine.stop('all');
  else if (a === 'pauseAll') setPaused(!paused);
  else if (a === 'hide1h') { pet.hide(); clearTimeout(petHideTimer); petHideTimer = setTimeout(() => pet.showInactive(), 3600000); }
}

const handlers = {
  getState: () => ({ missions: store.list('missions'), tasks: store.list('tasks'), cards: store.list('cards'), chats: [...store.list('chats'), ...mailChats],
    settings: store.getSettings(), usage: engine.usageToday(), sys, away, paused, yielding: yielding.get(),
    mail: { signedIn: existsSync(TOKEN_FILE), login: mailLogin, error: mailError } }),
  // Server-side merge: the renderer's copy of settings.mail may hold a stale lastSeen.
  mailEnable: (on) => { store.setSettings({ mail: { ...store.getSettings().mail, enabled: !!on } }); pollMail(); },
  mailSignIn: async () => {
    if (mailLogin) return;
    mailError = '';
    if (!config.features.mail) { mailError = 'Mail is off: set features.mail and microsoft.clientId in config.json.'; return broadcast(); }
    try {
      const l = await mail.startLogin();
      const u = new URL(l.verificationUri);
      // Only ever open Microsoft's own sign-in page in the browser.
      if (u.protocol !== 'https:' || !/(?:^|\.)microsoft(?:online)?\.com$/i.test(u.hostname)) throw new Error(`Unexpected sign-in link: ${u.href}`);
      mailLogin = { userCode: String(l.userCode), verificationUri: u.href };
      clipboard.writeText(mailLogin.userCode);
      await shell.openExternal(u.href);
      l.done.then(() => { mailLogin = null; broadcast(); pollMail(); },
        (e) => { mailLogin = null; mailError = e.message; broadcast(); });
    } catch (e) { mailError = e.message; }
    broadcast();
  },
  mailSignOut: async () => { await mail.logout(); broadcast(); },
  submit: (text, source) => startMission(text, source || 'chat'),
  chat: (text) => chat(text),
  barAsk,
  answerCard: (id, allow, always) => engine.answerCard(id, allow, always),
  stop: (which) => engine.stop(which),
  retry: (id) => engine.retry(id),
  openPath: async (p) => { if (typeof p === 'string' && p) await shell.openPath(p); },
  search: (q) => search(q),
  runResult,
  hideBar: () => bar.hide(),
  petAction,
  // coach goes through its allowlisted coachSave, so the stop phrase hash and stand-down can't be set from here.
  saveSettings: (arg) => { const { coach, ...partial } = arg || {}; return store.setSettings(partial); },
  setPetInteractive: (on) => pet.setIgnoreMouseEvents(!on, { forward: true }),
  // Hub: read-only facts no stream reports (WhatsApp link, alarms, recent glances, kept installers).
  // What the windows may know about the install (no paths or ids): name, hotkey, prefix, feature switches, pet look.
  getConfig: () => ({ assistant: { name: NAME, hotkey: config.assistant.hotkey, commandPrefix: config.assistant.commandPrefix, callUser: config.assistant.callUser },
    features: config.features, pet: config.pet, problems: config.problems }),
  getHub: () => hubFacts({ version: app.getVersion(), hookOk, hotkey: config.assistant.hotkey, paused, wa, alarms: store.list('alarms'),
    glances: vision.last(), installersDir: join(DATA, 'installers') }),
};
for (const [name, fn] of Object.entries(v2.handlers)) handlers[name] ??= fn; // a stream can't replace a v1 handler
for (const [name, fn] of Object.entries(handlers)) ipcMain.handle(name, (_e, ...args) => fn(...args));

// Pet drag: the renderer sends small moves; the spot is saved once the drag settles.
let petPosTimer = null;
ipcMain.on('pet:move', (e, dx, dy) => {
  if (e.sender !== pet.webContents || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const [x, y] = pet.getPosition();
  pet.setBounds({ x: Math.round(x + dx), y: Math.round(y + dy), width: 200, height: 200 }); // setBounds: setPosition can grow a transparent window on HiDPI
  clearTimeout(petPosTimer);
  petPosTimer = setTimeout(() => { const [px, py] = pet.getPosition(); store.setSettings({ petPos: { x: px, y: py } }); }, 500);
});

// ---- tray ----
const tray = SMOKE ? { setToolTip() {}, on() {}, setContextMenu() {} } : new Tray(nativeImage.createFromPath(join(SRC, 'ui', 'icon.png')));
tray.setToolTip(NAME);
tray.on('click', showDashboard);
function buildTray() {
  const y = yielding.get();
  tray.setToolTip(y.on ? `${NAME}: giving resources to other work (${y.reason})` : NAME);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Dashboard', click: showDashboard },
    ...(y.on ? [{ label: `Yielding: ${y.reason}`, enabled: false }] : []),
    { label: 'Show pet', click: () => { clearTimeout(petHideTimer); pet.showInactive(); } },
    { label: 'Pause all (glances and new tasks)', type: 'checkbox', checked: paused, click: (i) => setPaused(i.checked) },
    { label: 'Stop all', click: () => engine.stop('all') },
    ...v2.tray,
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}
buildTray();

// Agents are children: end them with Ollie. Their tasks stay 'working' in the store, so recover() resumes them next start.
app.on('will-quit', () => {
  try { usage.stop(); } catch {}
  globalShortcut.unregisterAll();
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='claude.exe'" | ForEach-Object { taskkill /pid $_.ProcessId /T /F | Out-Null }`],
    { windowsHide: true, timeout: 10000 });
  } catch {}
});

log(`${NAME} started (pid ${process.pid})`);
// <smoke> OLLIE_SMOKE only: the hub's IPC from the hidden companion window, one nudge, then quit when the script drops data\smoke-quit.
if (SMOKE) {
  const wc = companion.webContents;
  if (wc.isLoading()) await new Promise((ok) => wc.once('did-finish-load', ok));
  for (const fn of ['getDayPlan', 'getLevels', 'getKnows', 'getConfig']) {
    try { log(`smoke ipc ${fn}: ok ${await wc.executeJavaScript(`window.ollie.${fn}().then((r) => JSON.stringify(r).length)`)} chars`); }
    catch (e) { log(`smoke ipc ${fn}: failed ${e.message}`); }
  }
  await v2.onBack('back');
  log('smoke ready');
  setInterval(() => { if (existsSync(join(DATA, 'smoke-quit'))) app.quit(); }, 500);
}
// </smoke>
}
