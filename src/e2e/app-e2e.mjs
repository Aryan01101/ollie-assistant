// End-to-end test of "prompting Ollie" through the real hub, companion and quick-bar UI: the real preload, the real store,
// engine, planner, coach, scout/outbox and command router, all on a TEMP data dir. Agents, local models and every sender
// (mail, LinkedIn, WhatsApp) are fakes, so nothing leaves this PC. Never touches the real data folder.
// Run: npx electron e2e/app-e2e.mjs        (writes %TEMP%\ollie-app-e2e.json)
// The handlers below mirror main.mjs's (main.mjs runs the whole app and holds the single-instance lock, so it can't be loaded here).
import { app, BrowserWindow, ipcMain } from 'electron';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../core/store.mjs';
import { createEngine } from '../core/engine.mjs';
import { planMission } from '../core/planner.mjs';
import { routeChat } from '../core/router.mjs';
import { handleCommand, runExtra, pcCommand } from '../core/commands.mjs';
import { createCoach } from '../core/coach.mjs';
import { createOutbox } from '../core/outbox.mjs';
import { createScout } from '../core/scout.mjs';
import { createMind } from '../core/mind.mjs';
import { createStop } from '../core/stop.mjs';
import { createDays } from '../core/days.mjs';
import { createClaims } from '../core/claims.mjs';
import { createKnows } from '../core/knows.mjs';
import { createLook, lookQuestion, lookArgs } from '../core/look.mjs';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = mkdtempSync(join(tmpdir(), 'ollie-app-e2e-'));
const results = { dataDir: DATA, checks: [], failed: 0 };
const check = (name, ok, detail = '') => { results.checks.push({ name, ok: !!ok, detail }); if (!ok) results.failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- fakes: agents, local model, senders ----
const sent = [], notes = [], agentRuns = [];
function fakeRunAgent({ prompt, systemPrompt }) {
  const planner = /Ollie planner/.test(systemPrompt || '');
  agentRuns.push(planner ? 'plan' : 'work');
  const on = {}, sessionId = `sess-${agentRuns.length}`;
  const done = (async () => {
    await sleep(30); on.session?.(sessionId);
    if (planner) return { result: '```json\n{"tasks":[{"key":"t1","title":"Research the brief","kind":"research","deps":[]},{"key":"t2","title":"Write it up","kind":"write","deps":["t1"]}]}\n```', costUsd: 0 };
    await sleep(150);
    return { result: `done: ${String(prompt).slice(0, 40)}`, costUsd: 0.01, sessionId };
  })();
  return { pid: 1, on: (e, cb) => { on[e] = cb; }, stop() {}, done };
}
const fakeChat = async () => 'Hi! I am here.';
const classify = async (text) => (/^(hi|hello|how are you|what's up)/i.test(text) ? 'chat' : 'mission');
const senders = { email: async (d) => { sent.push(['email', d.to?.email]); return 'saved_draft'; }, linkedin: async (d) => { sent.push(['linkedin', d.to?.linkedin]); return 'copied'; } };

app.whenReady().then(async () => {
  let store = createStore(DATA);
  const tell = (t) => notes.push(t);
  const engine = createEngine({ store, runAgent: fakeRunAgent, planMission, maxParallel: 3 });
  const stopCheck = createStop({ store }).check;
  const v2 = { commands: [], handlers: {} };
  const coach = createCoach({ store, tell, notify: tell, procs: { listProcesses: async () => [], kill: async () => false } });
  v2.commands.push(coach.command); Object.assign(v2.handlers, coach.handlers);
  const outbox = createOutbox({ store, senders, rewrite: async (t) => t });
  const scout = createScout({ store, engine, tell, chat: fakeChat, outbox, coach: () => coach });
  v2.commands.push(scout.command); Object.assign(v2.handlers, scout.handlers);
  const mind = createMind({ store, engine, chat: fakeChat, coach, canThink: () => false });
  v2.commands.push(mind.command); Object.assign(v2.handlers, mind.handlers);
  store.put('goals', { title: 'Ship demo-app 1.0', status: 'active', progress: 10, due: null, notes: '' }); // the day plan has a goal to plan for
  const days = createDays({ store, tell, coach: () => coach, now: () => new Date().setHours(10, 0, 0, 0) }); // 10:00 today, so quiet hours never skip the day checks
  v2.commands.push(days.command); Object.assign(v2.handlers, days.handlers);
  const levels = createClaims({ store });
  v2.commands.push(levels.command); Object.assign(v2.handlers, levels.handlers);
  const knows = createKnows({ store, mind: () => mind, goalSave: mind.handlers.goalSave, identity: () => readFileSync(join(SRC, 'core', 'identity.md'), 'utf8'), ghLogin: async () => 'octo' });
  v2.commands.push(knows.command); Object.assign(v2.handlers, knows.handlers);

  // Same shape as main.mjs chat() (mail and projects off).
  const chatRow = (role, text, missionId, extra = {}) => store.put('chats', { role, text, at: Date.now(), missionId, ...extra });
  async function chat(text, { source = 'chat', window = '' } = {}) {
    const stood = stopCheck(text);
    if (stood) return { reply: stood };
    const user = chatRow('user', text);
    const say = (reply, missionId) => { chatRow('ollie', reply, missionId); return { reply, missionId }; };
    const ext = pcCommand(text) && await runExtra(pcCommand(text), v2.commands);
    if (ext) return say(ext);
    if (pcCommand(text)) return say(await handleCommand(pcCommand(text), { engine, store, sessions: () => [], state: {}, extra: v2.commands }));
    const r = await routeChat(text, { classify });
    if (r.type === 'calc') return say(`= ${r.value}`);
    if (r.type === 'chat') return say(await fakeChat(text));
    const id = engine.submit(window ? `${text}\n\n(Active window: ${window})` : text, source);
    store.patch('chats', user.id, { missionId: id });
    return say('On it. Mission started; tasks will show on the board.', id);
  }
  const barWindow = 'Budget.xlsx - Excel'; // what main's captureBarWindow would send
  // Look with the capture and the Claude job mocked (no real screenshot is ever taken here).
  const lookRuns = [];
  const look = createLook({ dir: join(DATA, 'look'), settings: () => store.getSettings(), state: () => ({ paused: false, yielding: { on: false } }),
    foreground: async () => ({ title: barWindow, app: 'EXCEL', hwnd: 1 }), capture: async () => Buffer.from('fake-png'),
    ask: async (prompt, { cwd, name }) => { lookRuns.push({ args: lookArgs(name), had: existsSync(join(cwd, name)), prompt }); return 'The sheet totals 42.'; } });
  const handlers = {
    getState: () => ({ missions: store.list('missions'), tasks: store.list('tasks'), cards: store.list('cards'), chats: store.list('chats'),
      settings: store.getSettings(), usage: engine.usageToday(), sys: {}, away: false, paused: false, yielding: { on: false }, mail: { signedIn: false } }),
    submit: (text, source) => { const id = engine.submit(text, source || 'chat'); chatRow('user', text, id); return id; },
    chat,
    answerCard: (id, allow, always) => engine.answerCard(id, allow, always),
    stop: (w) => engine.stop(w), retry: (id) => engine.retry(id),
    saveSettings: (arg) => { const { coach: _c, ...partial } = arg || {}; return store.setSettings(partial); },
    search: async (q) => [{ kind: 'mission', title: `Ask Ollie: ${q}`, payload: { text: q } }],
    runResult: async (r) => { if (r?.kind !== 'mission') return; const ext = pcCommand(r.payload.text) && await runExtra(pcCommand(r.payload.text), v2.commands); if (ext) notes.push(ext); else handlers.submit(r.payload.text, 'bar'); },
    barAsk: async (text, withWindow) => { const q = lookQuestion(text); if (q !== null) return { reply: withWindow ? await look(q) : "The window chip is off, so I won't look.", started: '' };
      const r = await chat(text, { source: 'bar', window: withWindow ? barWindow : '' }); return { reply: r.reply, started: r.missionId ? text.slice(0, 80) : '' }; },
    hideBar: () => {}, petAction: (a) => { handlers.lastPet = a; }, setPetInteractive: () => {}, openPath: () => {},
    getHub: () => ({ version: 'e2e', hookOk: true, hotkey: 'Control+Space', whatsapp: null, alarms: [], glances: [] }),
    track: () => {},
    getConfig: () => ({ assistant: { name: 'Ollie', hotkey: 'Control+Space', commandPrefix: 'pc', callUser: '' }, features: {}, pet: {}, problems: [] }),
    getPlugins: () => [],
    // streams this test leaves off: the hub shows them as "not connected"
    ...Object.fromEntries(['getUpgrade', 'getFleet', 'getIdeas', 'getGithub', 'getProjects', 'getModels', 'getRemote'].map((k) => [k, () => null])),
  };
  for (const [k, fn] of Object.entries(v2.handlers)) handlers[k] ??= fn;
  for (const [k, fn] of Object.entries(handlers)) if (typeof fn === 'function') ipcMain.handle(k, (_e, ...a) => fn(...a));
  ipcMain.on('pet:move', () => {});

  const webPreferences = { preload: join(SRC, 'preload.cjs'), contextIsolation: true, sandbox: true };
  const page = (n) => join(SRC, 'ui', n, 'index.html');
  const hub = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences });
  const comp = new BrowserWindow({ width: 400, height: 560, show: false, webPreferences });
  const bar = new BrowserWindow({ width: 680, height: 470, show: false, webPreferences });
  const errors = [];
  for (const w of [hub, comp, bar]) w.webContents.on('console-message', (e) => { if ((e.level ?? e.params?.level) === 'error' || e.level === 3) errors.push(e.message); });
  store.on('change', () => { for (const w of [hub, comp, bar]) if (!w.isDestroyed()) w.webContents.send('change'); });
  const js = (w, code) => w.webContents.executeJavaScript(code);
  const until = async (w, cond, label, timeout = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { if (await js(w, cond)) return true; await sleep(40); } throw new Error(`timed out: ${label}`); };
  const go = async (r) => { await js(hub, `location.hash = '#${r}'; true`); await sleep(250); };
  // Types into the hub chat box and sends with the Send button, then waits for Ollie's reply bubble.
  const hubChat = async (text, expect) => {
    await go('chat');
    const n = store.list('chats').length;
    await js(hub, `(() => { const f = document.querySelector('form[data-form=chat]'); f.text.value = ${JSON.stringify(text)}; f.querySelector('button').click(); return true; })()`);
    const t0 = Date.now(); while (store.list('chats').length < n + 2 && Date.now() - t0 < 6000) await sleep(40);
    const reply = store.list('chats').at(-1)?.text || '';
    await until(hub, `document.querySelector('#chat .convo').textContent.includes(${JSON.stringify(reply.slice(0, 30))})`, `reply on screen: ${text}`).catch(() => {});
    return reply;
  };

  try {
    await Promise.all([hub.loadFile(page('dashboard')), comp.loadFile(page('companion')), bar.loadFile(page('bar'))]);
    await sleep(500);

    // ---- chat: plain questions and pc commands ----
    check('plain question gets a chat reply', /here/.test(await hubChat('hello Ollie', '')));
    check('a sum is answered at once', (await hubChat('12*7')) === '= 84');
    check('"pc help" lists core and coach commands', /pc status/.test(await hubChat('pc help')) && /pc promise/.test(store.list('chats').at(-1).text));
    check('"pc promises" with none open', (await hubChat('pc promises')) === 'No open promises.');
    const made = await hubChat('pc promise finish the README by tomorrow');
    check('"pc promise ... by ..." makes a promise', /^Promise #\d+: finish the README/.test(made), made);
    check('"pc promises" lists it', /finish the README/.test(await hubChat('pc promises')));
    check('"pc report" answers', /^Promised \d+, done \d+ today\./.test(await hubChat('pc report')));
    check('"pc status" answers', !!(await hubChat('pc status')));
    check('chat replies render in the hub conversation', await js(hub, `document.querySelector('#chat .convo').textContent.includes('Promised')`));
    // ---- the day by reply, and the companion keeps the thread ----
    await days.tick();
    const day = await hubChat('pc today');
    if (store.list('days').length) {
      check('"pc today" lists the goal task, numbered', /^Today \(\w+ day\)[\s\S]*\d\. Pick the next step for Ship demo-app 1\.0/.test(day), day);
      const n = day.split('\n').find((l) => /Ship demo-app/.test(l))?.match(/^(\d+)\./)?.[1];
      const when = await hubChat('pc when after lunch');
      check('"pc when <cue>" keeps the morning plan on today', /^Noted: .+, after lunch\.$/.test(when) && store.list('days')[0].plan?.cue === 'after lunch', when);
      check('"pc did <n>" closes it', (await hubChat(`pc did ${n}`)) === 'Done. Nice.' && store.list('days')[0].tasks[Number(n) - 1]?.status === 'done');
      const nx = await hubChat('pc next Write the quarterly report');
      check('"pc next <text>" keeps the pick for next week', /^Noted: Write the quarterly report\./.test(nx) && store.list('reviews').at(-1)?.next === 'Write the quarterly report', nx);
    } else check('"pc today" in quiet hours says so', /Quiet hours/.test(day), day);
    await js(comp, `window.__companion.tab('chat'); true`);
    await until(comp, `document.querySelector('#chatlog').textContent.includes('pc promises') && !!document.querySelector('#chatlog .msg.ollie')`, 'companion chat history').then(() => check('companion chat shows the earlier thread', true), (e) => check('companion chat shows the earlier thread', false, e.message));
    await js(comp, `window.__companion.tab('now'); true`);

    // ---- mission through the planner (fake agent) ----
    const before = store.list('missions').length;
    const r = await hubChat('Write a one-page brief on home solar panels');
    check('a task request starts a mission', /Mission started/.test(r));
    await until(hub, 'true', 'noop');
    const t0 = Date.now(); while (Date.now() - t0 < 8000 && !(store.list('missions').at(-1)?.status === 'done')) await sleep(50);
    const m = store.list('missions').at(-1), ts = store.list('tasks', (t) => t.missionId === m.id);
    check('planner split the mission into 2 tasks and both ran in order', store.list('missions').length === before + 1 && ts.length === 2 && ts.every((t) => t.status === 'done'), ts.map((t) => `${t.title}:${t.status}`).join(', '));
    check('mission finished and posted its summary to chat', m.status === 'done' && store.list('chats').some((c) => c.missionId === m.id && c.role === 'ollie' && /Research the brief/.test(c.text)));
    await go('missions');
    await js(hub, `document.querySelector('[data-pick=missionView][value=history]').click(); true`); await sleep(300);
    check('missions board shows the finished tasks', await js(hub, `document.querySelector('#missions').textContent.includes('Write it up')`));

    // ---- New mission form ----
    await go('new');
    await js(hub, `(() => { const f = document.querySelector('form[data-form=mission]'); f.text.value = 'Tidy the notes folder'; f.querySelector('button.cta').click(); return true; })()`);
    await until(hub, `location.hash === '#missions'`, 'new mission goes to the board');
    check('New mission form submits and opens the board', store.list('missions').some((x) => x.text === 'Tidy the notes folder'));

    // ---- approvals: allow and deny with fake cards ----
    const ask = (summary) => engine.requestApproval({ tool_name: 'Bash', tool_input: { command: 'npm i x' }, category: 'install', reason: summary });
    const p1 = ask('Card one wants to install x.'), p2 = ask('Card two wants to install y.');
    await go('approvals');
    await until(hub, `document.querySelectorAll('#approvals [data-card]').length >= 2`, 'cards on the approvals page');
    await until(hub, `!document.querySelector('#navBadge').hidden && document.querySelector('#navBadge').textContent === '2'`, 'badge counts 2').then(() => check('sidebar badge counts waiting cards', true), (e) => check('sidebar badge counts waiting cards', false, e.message));
    const c1 = store.list('cards').find((c) => c.summary.startsWith('Card one'));
    await js(hub, `document.querySelector('#approvals [data-card=allow][data-id="${c1.id}"], #approvals [data-card][data-id="${c1.id}"]:not([data-card=deny]):not([data-card=always])').click(); true`);
    check('Allow in the hub resolves the request as allowed', (await Promise.race([p1, sleep(3000).then(() => 'timeout')])) === true);
    await until(comp, `document.querySelectorAll('#cards .appr').length === 1`, 'companion shows the other card');
    await js(comp, `[...document.querySelectorAll('#cards button')].find((b) => b.textContent === 'Deny').click(); true`);
    check('Deny in the companion resolves the request as denied', (await Promise.race([p2, sleep(3000).then(() => 'timeout')])) === false);
    await until(hub, `document.querySelector('#navBadge').hidden`, 'badge clears').then(() => check('badge clears when nothing waits', true), (e) => check('badge clears when nothing waits', false, e.message));
    const p3 = ask('Card three via WhatsApp text.');
    const n3 = store.list('cards').at(-1).n;
    check('"pc allow <n>" answers a card from chat', /Allowed card/.test(await hubChat(`pc allow ${n3}`)) && (await p3) === true);

    // ---- companion chat (Enter sends) ----
    await js(comp, `document.querySelector('#t-chat').click(); const q = document.querySelector('#q'); q.value = 'pc promises'; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true`);
    await until(comp, `document.querySelector('#chatlog').textContent.includes('finish the README')`, 'companion chat reply');
    check('companion chat runs pc commands (Enter sends)', true);

    // ---- hub chat: Enter sends, Shift+Enter does not ----
    await go('chat');
    const nEnter = store.list('chats').length;
    await js(hub, `(() => { const t = document.querySelector('form[data-form=chat] textarea'); t.value = 'line one'; t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true })); return true; })()`);
    await sleep(300);
    const shiftSent = store.list('chats').length !== nEnter;
    await js(hub, `(() => { const t = document.querySelector('form[data-form=chat] textarea'); t.value = 'pc status'; t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`);
    const te = Date.now(); while (store.list('chats').length < nEnter + 2 && Date.now() - te < 4000) await sleep(40);
    check('hub chat: Enter sends, Shift+Enter does not', !shiftSent && store.list('chats').at(-2)?.text === 'pc status');

    // ---- pet right-click menu: arrow keys move, Esc closes ----
    const pet = new BrowserWindow({ width: 200, height: 200, show: false, webPreferences });
    await pet.loadFile(page('pet')); await sleep(200);
    const petKeys = await js(pet, `(() => {
      document.querySelector('#pet').dispatchEvent(new MouseEvent('contextmenu', { clientX: 100, clientY: 140, bubbles: true, cancelable: true }));
      const key = (k) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      const seen = [document.activeElement.dataset.a]; key('ArrowDown'); seen.push(document.activeElement.dataset.a); key('ArrowUp'); key('ArrowUp'); seen.push(document.activeElement.dataset.a);
      key('Escape'); seen.push(document.querySelector('#menu').classList.contains('open'));
      return seen; })()`);
    check('pet menu: arrow keys move and wrap, Esc closes', JSON.stringify(petKeys) === '["dashboard","pauseAll","hide1h",false]', JSON.stringify(petKeys));
    pet.webContents.send('petState', { state: 'idle', paused: true }); await sleep(100);
    const lbl1 = await js(pet, `document.querySelector('[data-a=pauseAll]').textContent`);
    pet.webContents.send('petState', { state: 'idle', paused: false }); await sleep(100);
    const lbl2 = await js(pet, `document.querySelector('[data-a=pauseAll]').textContent`);
    check('pet menu says Resume while paused, Pause all otherwise', lbl1 === 'Resume' && lbl2 === 'Pause all', `${lbl1} / ${lbl2}`);
    pet.destroy();

    // ---- quick bar: answers stay in the bar, follow-ups continue the thread, missions link the hub ----
    const barEnter = (text) => js(bar, `(() => { const q = document.querySelector('#q'); q.value = ${JSON.stringify(text)}; q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
    const barThread = `document.querySelector('#thread').textContent`;
    bar.webContents.send('barContext', barWindow);
    await until(bar, `!document.querySelector('#ctx').hidden && document.querySelector('#ctxtitle').textContent === ${JSON.stringify(barWindow)}`, 'window chip')
      .then(() => check('quick bar shows the active-window chip', true), (e) => check('quick bar shows the active-window chip', false, e.message));
    const notesBefore = notes.length;
    await barEnter('hello there');
    await until(bar, `!document.querySelector('#answer').hidden && ${barThread}.includes('Hi! I am here.') && !document.querySelector('#thread .pending')`, 'bar answer')
      .then(() => check('a bar question renders its reply in the bar', true), (e) => check('a bar question renders its reply in the bar', false, e.message));
    await barEnter('pc promises');
    await until(bar, `${barThread}.includes('finish the README') && document.querySelectorAll('#thread .msg.me').length === 2`, 'bar follow-up')
      .then(() => check('a follow-up in the bar continues the thread (pc command answered there)', store.list('chats').some((c) => c.text === 'hello there')), (e) => check('a follow-up in the bar continues the thread (pc command answered there)', false, e.message));
    check('no toast for bar replies', notes.length === notesBefore, notes.slice(notesBefore).join(' | '));
    const chatsBefore = store.list('chats').length;
    await barEnter('pc look what is the total?');
    await until(bar, `${barThread}.includes('The sheet totals 42.') && !document.querySelector('#thread .pending')`, 'look answer')
      .then(() => check('"pc look" answers in the bar from one mocked window capture, then deletes it, keeps no chat row',
        lookRuns.length === 1 && lookRuns[0].had && lookRuns[0].args.includes('Read(./window.png)') && /Question: what is the total\?/.test(lookRuns[0].prompt)
          && readdirSync(join(DATA, 'look')).length === 0 && store.list('chats').length === chatsBefore, JSON.stringify(lookRuns.map((r) => r.had))),
        (e) => check('"pc look" answers in the bar from one mocked window capture, then deletes it, keeps no chat row', false, e.message));
    store.setSettings({ look: { enabled: false } });
    await barEnter('pc look again');
    await until(bar, `${barThread}.includes('Look is off')`, 'look off').then(() => check('with the Look switch off, Look is refused', lookRuns.length === 1), (e) => check('with the Look switch off, Look is refused', false, e.message));
    store.setSettings({ look: { enabled: true } });
    await barEnter('Summarise yesterday');
    const tb = Date.now(); while (!store.list('missions').some((x) => x.text.startsWith('Summarise yesterday') && x.source === 'bar') && Date.now() - tb < 4000) await sleep(40);
    check('quick bar text becomes a mission, with the active window as context', store.list('missions').some((x) => x.text === `Summarise yesterday\n\n(Active window: ${barWindow})` && x.source === 'bar'));
    await until(bar, `${barThread}.includes('Started: Summarise yesterday') && !document.querySelector('#openhub').hidden`, 'started')
      .then(() => check('the bar says "Started:" with Open hub', true), (e) => check('the bar says "Started:" with Open hub', false, e.message));
    await js(bar, `document.querySelector('#ctxbtn').click(); true`);
    await barEnter('Tidy the downloads folder');
    const tc = Date.now(); while (!store.list('missions').some((x) => x.text.startsWith('Tidy the downloads')) && Date.now() - tc < 4000) await sleep(40);
    check('with the chip off, the window is not sent', store.list('missions').some((x) => x.text === 'Tidy the downloads folder'));
    await js(bar, `document.querySelector('#openchat').click(); true`); await sleep(100);
    check('"Open in chat" opens the companion on Chat and clears the bar', handlers.lastPet === 'chat' && await js(bar, `document.querySelector('#answer').hidden && !document.querySelector('#thread').children.length`));

    // ---- promises from the hub form, mark done ----
    await go('promise');
    await js(hub, `(() => { const f = document.querySelector('form[data-form=promise]'); f.text.value = 'Send the invoice'; f.due.value = 'tomorrow'; f.querySelector('button').click(); return true; })()`);
    await until(hub, `(document.querySelector('.pagemsg')?.textContent || '').startsWith('Promise #')`, 'promise made message');
    check('promise form makes a promise and says so', store.list('commitments').some((c) => c.text === 'Send the invoice'));
    await go('coach');
    const inv = store.list('commitments').find((c) => c.text === 'Send the invoice');
    await js(hub, `document.querySelector('[data-act=commit][data-status=done][data-id="${inv.id}"]').click(); true`);
    await until(hub, 'true', 'noop'); await sleep(300);
    check('Mark done closes the promise', store.get('commitments', inv.id).status === 'done');

    // ---- outreach: approve sends exactly the text on screen, through the (fake) sender ----
    const d = outbox.create({ channel: 'email', to: { name: 'Jane', role: 'Talent', company: 'Acme', email: 'jane@example.com' }, why: 'test', subject: 'Hi', text: 'Hello Jane, exact text.' });
    await go('outreach');
    await until(hub, `!!document.querySelector('[data-ob=approve][data-id="${d.id}"]')`, 'draft on the outreach page');
    await js(hub, `document.querySelector('[data-ob=approve][data-id="${d.id}"]').click(); true`);
    const to = Date.now(); while (!sent.length && Date.now() - to < 4000) await sleep(40);
    check('Approve on Outreach sends the shown draft once, via the fake sender', sent.length === 1 && sent[0][1] === 'jane@example.com' && store.get('outbox', d.id).status !== 'draft', JSON.stringify(sent));
    sent.length = 0;

    // ---- What's new: on Home above Today until Dismiss, which saves the release to settings ----
    await go('home');
    await until(hub, `!document.querySelector('#whatsNew').hidden && document.querySelector('#whatsNew').nextElementSibling.id === 'todayCard' && /What’s new/.test(document.querySelector('#whatsNew').textContent)`, 'whats new card')
      .then(() => check('Home shows the What\'s new card above Today', true), (e) => check('Home shows the What\'s new card above Today', false, e.message));
    await js(hub, `document.querySelector('#whatsNew [data-act=whatsNew]').click(); true`);
    await until(hub, `document.querySelector('#whatsNew').hidden`, 'whats new dismissed')
      .then(() => check('Dismiss hides What\'s new and saves the release', !!store.getSettings().whatsNewSeen), (e) => check('Dismiss hides What\'s new and saves the release', false, e.message));

    // ---- levels: the Home card, a claim from the hub form and from chat, the motivation switches ----
    if (store.list('days')[0]?.plan) await until(hub, `(document.querySelector('#todayCard')?.textContent || '').includes('You said: after lunch')`, 'plan on Today')
      .then(() => check('the Today card shows the morning plan', true), (e) => check('the Today card shows the morning plan', false, e.message));
    await until(hub, `!document.querySelector('#levelCard').hidden && /Level \\d+/.test(document.querySelector('#levelCard').textContent) && /Rank D/.test(document.querySelector('#levelCard').textContent)`, 'level card')
      .then(() => check('Home shows the Level card with Level and Rank', true), (e) => check('Home shows the Level card with Level and Rank', false, e.message));
    await go('levels');
    await js(hub, `(() => { const f = document.querySelector('form[data-form=claim]'); f.kind.value = 'pr'; f.proof.value = 'https://github.com/example/demo/pull/1'; f.title.value = 'Fix the date parser'; f.querySelector('button.cta').click(); return true; })()`);
    await until(hub, `(document.querySelector('.pagemsg')?.textContent || '').startsWith('Claimed') && document.querySelector('#levels').textContent.includes('Fix the date parser')`, 'claim made')
      .then(() => check('the claim form stores a claim with proof and shows it as a trophy', store.list('claims').some((c) => c.kind === 'pr' && c.verified === 'evidence')), (e) => check('the claim form stores a claim with proof and shows it as a trophy', false, e.message));
    check('"pc claim" with a note is a self claim; "pc level" answers', /counts for XP, not Rank/.test(await hubChat('pc claim grade got an A in statistics')) && /^Level \d+ .*Rank D\. 2 more claims/.test(await hubChat('pc level')));
    await go('motivation');
    check('Motivation lists the evening close-out switch', await js(hub, `!!document.querySelector('#motivation [data-motivation=closeout]')`));
    check('Motivation lists the morning plan and Sunday review switches', await js(hub, `!!document.querySelector('#motivation [data-motivation=plan]') && !!document.querySelector('#motivation [data-motivation=review]')`));
    await js(hub, `document.querySelector('#motivation [data-motivation=nudges]').click(); true`); await sleep(300);
    await js(hub, `document.querySelector('#motivation [data-motivation=xp]').click(); true`); await sleep(300);
    const mot = store.getSettings().motivation || {};
    check('motivation switches save', mot.nudges === false && mot.xp === false, JSON.stringify(mot));
    await go('home');
    await until(hub, `!/XP to Level/.test(document.querySelector('#levelCard').textContent)`, 'xp hidden')
      .then(() => check('with XP off, the Level card drops Level and XP', true), (e) => check('with XP off, the Level card drops Level and XP', false, e.message));

    // ---- What Ollie knows: the page, the owner profile, Forget from the hub and by "pc forget" ----
    await go('knows');
    await until(hub, `document.querySelector('#knows').textContent.includes('Your profile') && document.querySelector('#knows').textContent.includes('What you told Ollie in chat') && document.querySelector('#knows').textContent.includes('core/identity.md')`, 'knows page')
      .then(() => check('"What Ollie knows" renders the profile and every source', true), (e) => check('"What Ollie knows" renders the profile and every source', false, e.message));
    check('the GitHub login is prefilled from gh', (await js(hub, `document.querySelector('form[data-form=owner] [name=github]').value`)) === 'octo');
    const ownerForm = (o) => js(hub, `(() => { const f = document.querySelector('form[data-form=owner]'); Object.entries(${JSON.stringify(o)}).forEach(([k, v]) => { f[k].value = v; }); f.querySelector('button.cta').click(); return true; })()`);
    await ownerForm({ name: 'Sam Example', timezone: 'Mars/Base' });
    await until(hub, `(document.querySelector('.pagemsg')?.textContent || '').includes('Unknown timezone')`, 'bad timezone refused')
      .then(() => check('a bad timezone is refused and nothing saves', store.getSettings().owner?.name !== 'Sam Example'), (e) => check('a bad timezone is refused and nothing saves', false, e.message));
    await ownerForm({ name: 'Sam Example', github: 'octo-cat', timezone: 'Europe/London' });
    await until(hub, `(document.querySelector('.pagemsg')?.textContent || '') === 'Profile saved.'`, 'profile saved').catch(() => {});
    check('the owner profile saves to settings.owner', JSON.stringify(store.getSettings().owner) === JSON.stringify({ name: 'Sam Example', github: 'octo-cat', timezone: 'Europe/London' }), JSON.stringify(store.getSettings().owner));
    const hello = store.list('chats').find((c) => c.role === 'user' && c.text === 'hello Ollie');
    await js(hub, `document.querySelector('[data-act=knows][data-op=forget][data-key="chat:${hello?.id}"]').click(); true`);
    await until(hub, `(document.querySelector('.pagemsg')?.textContent || '').startsWith('Forgotten')`, 'forgotten').catch(() => {});
    check('Forget on the page removes that chat message', !store.get('chats', hello?.id) && !(await js(hub, `!!document.querySelector('[data-key="chat:${hello?.id}"]')`)));
    const readme = () => store.list('chats').filter((c) => c.role === 'user' && /README/.test(c.text) && !/^pc forget/.test(c.text)).length;
    const nReadme = readme();
    const found = await hubChat('pc forget README');
    check('"pc forget <words>" lists numbered matches', /^Found \d+:\n1\. \[Chat\]/.test(found), found);
    check('"pc forget <n>" forgets that one', /^Forgotten: /.test(await hubChat('pc forget 1')) && readme() === nReadme - 1);

    // ---- settings toggles save and reload ----
    await go('settings');
    await js(hub, `document.querySelectorAll('#settings details').forEach((d) => { d.open = true; }); true`);
    const flip = async (sel) => { await js(hub, `document.querySelector(${JSON.stringify(sel)}).click(); true`); await sleep(300); };
    await flip('#settings [data-stream=scout]');
    await flip('#settings [data-visual=trackCursor]');
    await flip('#settings [data-tool=screen]');
    await flip('#settings [data-stream=coach]');
    await js(hub, `(() => { const r = [...document.querySelectorAll('#settings [data-pick=level]')].find((x) => !x.checked); r.click(); return r.value; })()`).then((v) => { results.level = v; });
    await sleep(300);
    store = createStore(DATA); // reload from disk
    const s = store.getSettings();
    check('settings toggles persist across a reload', s.motivation?.nudges === false && s.scout.enabled === false && s.visuals.trackCursor === false && s.tools.screen === false && s.coach.enabled === false && s.level === results.level,
      JSON.stringify({ scout: s.scout.enabled, track: s.visuals.trackCursor, screen: s.tools.screen, coach: s.coach.enabled, level: s.level }));
    check('nothing was sent outside (mail, LinkedIn, WhatsApp)', sent.length === 0, JSON.stringify(sent));
    check('no console errors in the hub, companion or bar', !errors.length, errors.slice(0, 5).join(' | '));
  } catch (e) {
    check('app e2e run', false, e.stack);
  }
  writeFileSync(join(tmpdir(), 'ollie-app-e2e.json'), JSON.stringify(results, null, 1));
  console.log(`\n${results.checks.length - results.failed}/${results.checks.length} checks passed. Data dir: ${DATA}`);
  app.exit(results.failed ? 1 : 0);
});
