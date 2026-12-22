// Fake window.ollie for browser preview (python -m http.server in src/ui). Electron's preload replaces it.
// Pet preview: pet/index.html?state=coding&count=3, or ?state=nagging&mood=proud&reaction=fired_up (eyes follow the mouse), ?color=%23ff77aa
// Every name, path and goal here is made up.
const now = Date.now();
const min = 60_000;
const listeners = new Set();
const q = new URLSearchParams(location.search);

const state = {
  missions: [
    { id: 'm1', text: 'Launch video pack for demo-app', source: 'chat', status: 'running', createdAt: now - 25 * min, summary: '' },
    { id: 'm2', text: 'Tidy the downloads folder', source: 'whatsapp', status: 'running', createdAt: now - 60 * min, summary: '' },
    { id: 'm3', text: 'Compare note-taking apps', source: 'bar', status: 'done', createdAt: now - 5 * 60 * min, summary: '• 8 apps compared, report at C:\\projects\\demo\\notes-apps.md' },
  ],
  tasks: [
    { id: 't1', n: 1, missionId: 'm1', title: 'Renderer', kind: 'render', gpu: true, cwd: 'C:\\projects\\demo', status: 'working', activity: 'rendering', progress: 'Bash: python render.py video clip3', startedAt: now - 14 * min },
    { id: 't2', n: 2, missionId: 'm2', title: 'File sorter', kind: 'code', gpu: false, cwd: 'C:\\Users\\me\\Downloads', status: 'working', activity: 'coding', progress: 'Bash: node sort.mjs', startedAt: now - 40 * min },
    { id: 't3', n: 3, missionId: 'm1', title: 'Musician', kind: 'other', gpu: true, cwd: 'C:\\projects\\demo', status: 'needs_you', activity: 'thinking', progress: 'wants to install a model', startedAt: now - 3 * min },
    { id: 't4', n: 4, missionId: 'm1', title: 'Writer', kind: 'write', gpu: false, cwd: 'C:\\projects\\demo', status: 'done', result: 'Captions → C:\\projects\\demo\\captions.md', startedAt: now - 20 * min, endedAt: now - 9 * min },
    { id: 't5', n: 5, missionId: 'm1', title: 'Jingle mix-down', kind: 'render', gpu: true, deps: ['t3'], cwd: 'C:\\projects\\demo', status: 'planned' },
    { id: 't6', n: 6, missionId: 'm3', title: 'App comparison', kind: 'research', gpu: false, cwd: 'C:\\projects\\demo', status: 'failed', result: 'Rate limited by a review site', startedAt: now - 5 * 60 * min, endedAt: now - 4 * 60 * min },
  ],
  cards: [
    { id: 'c1', n: 7, taskId: 't3', category: 'install', tool: 'Bash', summary: 'Musician wants to install a new model (4.2 GB).', status: 'pending', createdAt: now - 2 * min },
  ],
  chats: [
    { id: 'h1', role: 'user', text: 'Render the 5 demo-app clips, write captions and a 30 s jingle.', at: now - 25 * min, missionId: 'm1' },
    { id: 'h2', role: 'ollie', text: 'Plan: 3 agents in parallel. GPU jobs run one at a time.', at: now - 25 * min, missionId: 'm1' },
    { id: 'h3', role: 'user', text: 'pc tidy my downloads folder', at: now - 60 * min, missionId: 'm2' },
  ],
  settings: {
    level: 'master',
    tools: { screen: true, files: true, terminal: true, browser: true, whatsapp: true },
    blockApps: ['bank', '1password', 'bitwarden', 'keepass', 'inprivate', 'incognito', 'whatsapp', 'outlook'],
    alwaysAllow: [], defaultCwd: 'C:\\projects',
    mail: { enabled: false, lastSeen: null },
  },
  usage: { costUsd: 3.42, tasks: 11 },
  sys: { cpu: 34, ram: { used: 21, total: 32 }, gpu: { util: 61, memUsed: 9800, memTotal: 16303 } },
  away: false,
  mail: { signedIn: false, login: null, error: '' },
};

const day = 24 * 60 * min;
const v2 = {
  mind: {
    mood: q.get('mood') || 'fired_up', lastBeatAt: now - 6 * min, nextBeatAt: now + 9 * min,
    journal: [
      { id: 'j1', at: now - 6 * min, kind: 'thought', text: 'demo-app 1.0 is 45 days out. A 20-minute push on the README today keeps it on track.' },
      { id: 'j2', at: now - 6 * min, kind: 'action', text: 'Asked coach to hold you to the README by 6 pm.', action: { name: 'promise', args: { text: 'README' } }, result: 'added #12' },
      { id: 'j3', at: now - 21 * min, kind: 'refused', text: 'Wanted to email the contact at Acme, but sending needs your approval.', action: { name: 'send', args: {} }, result: 'not allowed' },
      { id: 'j4', at: now - 36 * min, kind: 'skipped', text: 'GPU busy with a render, skipped this beat.' },
      { id: 'j5', at: now - 51 * min, kind: 'mood', text: 'Mood: fired_up (3 promises kept this week).', mood: 'fired_up' },
      { id: 'j6', at: now - 66 * min, kind: 'thought', text: '<script>alert("model output is escaped")</script>' },
    ],
    goals: [
      { id: 'g1', title: 'Ship demo-app 1.0', due: '2027-01-31', status: 'active', progress: 62, notes: '', seed: true, updatedAt: now - day },
      { id: 'g2', title: 'Run a 10k', due: '2027-04-30', status: 'active', progress: 15, notes: '', seed: true, updatedAt: now - 2 * day },
      { id: 'g3', title: 'Read 12 books', due: '2027-12-31', status: 'active', progress: 33, notes: '', seed: true, updatedAt: now - 3 * day },
      { id: 'g4', title: 'Learn to cook five dishes', due: null, status: 'active', progress: 40, notes: '', seed: true, updatedAt: now - day },
    ],
  },
  coach: {
    standingDown: false, nag: { level: 2, text: 'The demo-app README was due 5 pm' },
    summary: { open: 3, dueToday: 1, missedThisWeek: 1, doneThisWeek: 4 },
    commitments: [
      { id: 'k1', n: 12, text: 'README for demo-app', due: now + 2 * 60 * min, source: 'mind', ref: null, goalId: 'g1', status: 'open', level: 0, lastNudgeAt: 0, createdAt: now - 6 * min, doneAt: null },
      { id: 'k2', n: 9, text: 'Book the 10k race', due: now - 30 * min, source: 'chat', ref: null, goalId: 'g2', status: 'open', level: 2, lastNudgeAt: now - 10 * min, createdAt: now - day, doneAt: null },
    ],
    focus: null,
  },
  scout: {
    summary: { newJobs: 2, newIdeas: 1, drafts: 1 },
    opportunities: [
      { id: 'o1', n: 4, kind: 'job', title: 'Frontend developer', company: 'Acme', url: 'https://example.com/job/1', source: 'web', why: 'Matches the demo-app stack.', score: 86, contact: { name: 'Jane Doe', role: 'Hiring manager', company: 'Acme', email: 'jane@example.com' }, status: 'new', foundAt: now - 3 * 60 * min, confirmedBy: null },
      { id: 'o2', n: 5, kind: 'product', title: 'Habit tracker for small teams', company: '', url: '', source: 'ideas', why: 'You already built most of it in demo-app.', score: 71, contact: null, status: 'saved', foundAt: now - day, confirmedBy: null },
    ],
    outbox: [
      { id: 'x1', n: 6, opportunityId: 'o1', channel: 'email', to: { name: 'Jane Doe', role: 'Hiring manager', company: 'Acme', email: 'jane@example.com' }, why: 'A short hello before applying.', subject: 'Frontend developer role', text: 'Hi Jane, ...', status: 'draft', history: [{ at: now - 60 * min, kind: 'draft', text: 'Hi Jane, ...' }], sentAt: null, via: null },
    ],
  },
  upgrade: {
    summary: { queued: 1, ready: 1 },
    wishes: [
      { id: 'w1', n: 7, title: 'Faster bar search', why: 'Search takes 900 ms.', source: 'mind', status: 'ready', priority: 2, createdAt: now - 2 * day, branch: 'auto/bar-search', worktree: null, missionId: null, detail: '' },
      { id: 'w2', n: 8, title: 'Retry WhatsApp on drop', why: 'Crashed twice.', source: 'crash', status: 'queued', priority: 1, createdAt: now - day, branch: null, worktree: null, missionId: null, detail: '' },
    ],
    upgrades: [{ id: 'u1', wishId: 'w1', branch: 'auto/bar-search', commit: 'abc1234', prevCommit: 'ac6af0f', installer: null, prevInstaller: null, status: 'awaiting_install', tests: { pass: 141, fail: 0 }, coreChanged: [], at: now - 60 * min }],
    crashes: [{ id: 'c1', signature: 'wa-drop', message: 'WhatsApp socket closed', count: 2, firstAt: now - 2 * day, lastAt: now - day, wishId: 'w2' }],
  },
  fleet: {
    enabled: true, url: ['http://192.168.1.20:47800'], fingerprint: 'SHA256:3f:9a:11:c2', token: '••••••••',
    devices: [{ id: 'd1', name: 'Laptop', platform: 'darwin', version: 'abc1234-3', lastSeen: now - 4 * min, status: 'ok', detail: '' }],
    portability: ['sysstats.mjs uses nvidia-smi (Windows only)'],
  },
};

const ideas = {
  proposals: [
    { id: 'i1', n: 1, title: 'Voice notes to promises', why: 'Say a promise out loud.', source: 'idea', status: 'proposed', createdAt: now - 60 * min,
      scorecard: { does: 'Turns a voice note into a promise', goals: ['Ship demo-app 1.0'], value: 4, overlap: { feature: 'Coach', extendInstead: true }, cost: { ramMb: 300, loops: 0, sections: 0, loc: 120, upkeep: 2 },
        risk: ['microphone access'], evidence: 'coach:promise used 41 times in 30 days', verdict: 'merge', target: 'coach', reason: 'Fits inside Coach; no new section needed.', needsCoreCard: true } },
    { id: 'i2', n: 2, title: 'Weather on the home page', why: '', source: 'idea', status: 'proposed', createdAt: now - 2 * min },
    { id: 'i3', n: 3, title: 'Fleet', why: '', source: 'prune', status: 'proposed', createdAt: now - day },
  ],
  capacity: { caps: { hubSections: 8, backgroundLoops: 6, idleRamMb: 600 }, used: { hubSections: 8, backgroundLoops: 4 },
    features: [{ id: 'coach', label: 'Coach', section: 'coach', loops: 1, usageKeys: ['page:coach'] }, { id: 'fleet', label: 'Fleet', section: 'fleet', loops: 1, usageKeys: ['page:fleet'] }] },
  usage: [{ key: 'page:missions', kind: 'page', name: 'missions', count: 88, lastAt: now - min }, { key: 'page:coach', kind: 'page', name: 'coach', count: 41, lastAt: now - 9 * min },
    { key: 'bar:app', kind: 'bar', name: 'app', count: 30, lastAt: now - 60 * min }],
  unused: ['page:fleet'],
};

// Day plan: today's list (a Sunday-style free day) and the coming week.
const dkey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayPlan = {
  date: dkey(now), quiet: false, kind: 'free', capacity: 360, calendar: false,
  calendarState: { signedIn: false, login: null, error: '' },
  day: { id: 'dy1', date: dkey(now), dayType: null, plan: { taskId: 't-1', at: null, cue: 'after lunch', sent: false }, tasks: [
    { id: 't-1', key: 'c:k2', title: 'Book the 10k race', minutes: 30, commitmentId: 'k2', why: 'Promise overdue', priority: 90, status: 'open' },
    { id: 't-2', key: 'b:s1', title: 'Write the demo-app install guide', minutes: 45, goalId: 'g1', backlogId: 's1', why: 'For Ship demo-app 1.0 · behind schedule', priority: 85, status: 'done' },
    { id: 't-3', key: 'b:s2', title: 'Record the 3-minute demo-app demo', minutes: 60, goalId: 'g1', backlogId: 's2', why: 'For Ship demo-app 1.0 · behind schedule', priority: 70, status: 'open', held: 14 },
    { id: 't-4', key: 'b:s3', title: 'Run 5 km at an easy pace', minutes: 40, goalId: 'g2', backlogId: 's3', why: 'For Run a 10k · behind schedule', priority: 75, status: 'open' },
    { id: 't-5', key: 'b:s4', title: 'Read 40 pages', minutes: 45, goalId: 'g3', backlogId: 's4', why: 'For Read 12 books', priority: 50, status: 'open' },
    { id: 't-6', key: 'g:g4', title: 'Pick the next step for Learn to cook five dishes', minutes: 30, goalId: 'g4', why: 'For Learn to cook five dishes', priority: 50, status: 'skipped' },
  ] },
  week: Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now); d.setDate(d.getDate() + i);
    const kind = [0, 6].includes(d.getDay()) ? 'free' : i === 2 ? 'busy' : 'normal';
    const [count, minutes] = { free: [6, 330], normal: [4, 180], busy: [2, 60] }[kind];
    return { date: dkey(d), kind, count, minutes, top: i < 3 ? 'Write the quarterly report' : 'Record the 3-minute demo-app demo' };
  }),
};

// Level > Level and Home's Level card (core/levels.mjs computes these in the app; fixed numbers here).
const MOT = [['dailyList', 'Daily task list'], ['morning', 'Morning plan message'], ['plan', 'One plan in the morning'], ['nudges', 'Nudges when you sit down or a game closes'],
  ['xp', 'XP and Level'], ['rank', 'Rank from claims'], ['streak', 'Streak weeks'], ['bosses', 'Boss quests'], ['closeout', 'Evening close-out'], ['review', 'Sunday review'], ['reactions', 'Slime reactions']];
const levels = {
  level: 7, xp: 2490, into: 140, need: 550, stats: { knowledge: 9, craft: 12, reach: 3, wealth: 1, vitality: 13 },
  vitality: { value: 13, nights: 1, over: 0, low: false }, rank: { rank: 'D', claims: 1, major: 1, next: '2 more claims with proof for Rank C' },
  week: { activeDays: 3, streak: 2, tokens: 1, repaired: 1, rested: false },
  bosses: { featured: [{ id: 'g1', title: 'Ship demo-app 1.0', stat: 'craft', hp: 240, max: 600, progress: 60, phase: 2, state: 'fighting' },
    { id: 'g2', title: 'Run a 10k', stat: 'vitality', hp: 0, max: 300, progress: 100, phase: 3, state: 'final' }], gate: [], defeated: [] },
  claims: [{ id: 'cl1', kind: 'pr', title: 'Open-source contribution merged', tier: 'major', stat: 'craft', proof: { type: 'url', value: 'https://github.com/example/demo/pull/1' }, verified: 'auto', at: now - 3 * day }],
  kinds: { pr: { label: 'Open-source contribution merged', tier: 'major', stat: 'craft' }, release: { label: '1.0 release shipped', tier: 'headline', stat: 'craft' }, post: { label: 'Blog post or write-up published', tier: 'minor', stat: 'reach' } },
  motivation: MOT.map(([key, name]) => ({ key, name, what: 'What it does, in one line.', on: true })),
  log: [0, 1, 2, 3].map((i) => ({ week: dkey(now - i * 7 * day), tasks: 12 - i, nudges: 4, acted: 2 })),
};
// What getConfig and getPlugins return in the app (no paths or ids). ?off=scout,mail previews a feature switched off.
const config = { assistant: { name: q.get('name') || 'Ollie', hotkey: 'Control+Space', commandPrefix: 'pc', callUser: '' },
  features: Object.fromEntries(['whatsapp', 'mail', 'calendar', 'coach', 'scout', 'mind', 'dayplan', 'nudges', 'levels', 'closeout', 'upgrade', 'ideas', 'fleet', 'github', 'projects', 'look', 'vision', 'remote', 'plugins']
    .map((k) => [k, !(q.get('off') || '').split(',').includes(k)])),
  pet: { show: true, color: q.get('color') || '', trackCursor: true }, problems: [] };
const plugins = [{ name: 'dice', description: 'Rolls dice: pc roll 2d6', commands: ['roll'], error: '' }];
const changed = () => listeners.forEach((cb) => cb());
const task = (id) => state.tasks.find((t) => t.id === id);
let seq = 100;

window.ollie = {
  async getState() { return structuredClone(state); },
  onChange(cb) { listeners.add(cb); },
  async submit(text, source) {
    const m = { id: `m${++seq}`, text, source, status: 'planning', createdAt: Date.now(), summary: '' };
    state.missions.push(m);
    state.tasks.push({ id: `t${seq}`, n: seq, missionId: m.id, title: text.slice(0, 80), kind: 'other', cwd: state.settings.defaultCwd, status: 'planned' });
    changed();
    return m.id;
  },
  async chat(text) {
    state.chats.push({ id: `h${++seq}`, role: 'user', text, at: Date.now() });
    const reply = `(mock) On it: ${text}`;
    state.chats.push({ id: `h${++seq}`, role: 'ollie', text: reply, at: Date.now() });
    changed();
    return { reply };
  },
  async answerCard(id, allow) {
    const c = state.cards.find((x) => x.id === id);
    c.status = allow ? 'allowed' : 'denied';
    Object.assign(task(c.taskId), { status: allow ? 'working' : 'failed', endedAt: allow ? undefined : Date.now() });
    changed();
  },
  async stop(idOrAll) {
    for (const t of state.tasks) if ((idOrAll === 'all' || t.id === idOrAll) && ['working', 'planned', 'needs_you'].includes(t.status)) Object.assign(t, { status: 'stopped', endedAt: Date.now() });
    changed();
  },
  async retry(id) { Object.assign(task(id), { status: 'working', startedAt: Date.now(), endedAt: undefined }); changed(); },
  async openPath(p) { console.info('openPath', p); },
  async search(text) {
    const out = [];
    if (/^[\d\s+\-*/().^%x]+$/.test(text)) out.push({ kind: 'calc', title: '= 4', subtitle: text, payload: 4 });
    for (const name of ['Notepad', 'Blender', 'Visual Studio Code', 'Chrome']) {
      if (name.toLowerCase().includes(text.toLowerCase())) out.push({ kind: 'app', title: name, subtitle: 'App', payload: { name } });
    }
    out.push({ kind: 'file', title: `${text}.md`, subtitle: `C:\\projects\\demo\\${text}.md`, payload: { path: `C:\\projects\\demo\\${text}.md` } });
    out.push({ kind: 'mission', title: `Ask Ollie: ${text}`, subtitle: 'Hand off as a mission', payload: { text } });
    return out;
  },
  async runResult(r) { console.info('runResult', r); if (r.kind === 'mission') return this.submit(r.payload.text, 'bar'); },
  async hideBar() { console.info('hideBar'); },
  async barAsk(text) { return /^(write|make|research|build)\b/i.test(text) ? { reply: 'On it.', started: (await this.submit(text, 'bar')) && text.slice(0, 80) } : this.chat(text); },
  onBarContext(cb) { cb(q.get('window') ?? 'Inbox - Outlook'); },
  onPetState(cb) {
    cb({ state: q.get('state') || 'idle', count: Number(q.get('count') || 2), bubble: q.get('bubble') || (q.get('state') === 'nagging' ? 'The demo-app README was due 5 pm' : 'Renderer: clip 3 of 5'),
      mood: q.get('mood') || 'content', reaction: q.get('reaction') });
  },
  onPetCursor(cb) { document.addEventListener('mousemove', (e) => cb({ x: e.clientX, y: e.clientY })); },
  async petAction(a) { console.info('petAction', a); },
  async saveSettings(partial) { Object.assign(state.settings, partial); changed(); return structuredClone(state.settings); },
  async setPetInteractive(on) { document.documentElement.dataset.interactive = on; },
  async mailEnable(on) { state.settings.mail.enabled = on; changed(); },
  async mailSignIn() { state.mail.login = { userCode: 'ABCD1234', verificationUri: 'https://www.microsoft.com/link' }; changed(); },
  async mailSignOut() { Object.assign(state.mail, { signedIn: false, login: null }); changed(); },
  // v2 panels
  async getMind() { return structuredClone(v2.mind); },
  async mindThink() { v2.mind.journal.unshift({ id: 'j' + ++seq, at: Date.now(), kind: 'thought', text: '(mock) Thinking now: the README outline is the next small step.' }); changed(); },
  async goalSave(goal) { const i = v2.mind.goals.findIndex((g) => g.id === goal.id); v2.mind.goals[i] = { ...goal, updatedAt: Date.now() }; changed(); },
  async getKnows() {
    const T = (title, note, items) => ({ title, note, items });
    return { owner: { name: '', github: '', timezone: 'Europe/London', ...state.settings.owner }, ghLogin: state.settings.owner?.github ? '' : 'octo', groups: [
      T('Who Ollie is', 'Part of Ollie’s protected core: it can only change through a reviewed upgrade.', [{ key: 'identity', text: 'You are Ollie, a small slime who helps one person.', source: 'core/identity.md', locked: true }]),
      T('Your goals', 'Ollie plans your days and thinks about these. Drop one and it stops.', v2.mind.goals.filter((g) => g.status !== 'dropped').map((g) => ({ key: `goal:${g.id}`, text: g.title, source: 'Goals · you', at: g.updatedAt, edit: '#goal', forget: true }))),
      T('About you', 'Settings that describe you and change what Ollie does.', [{ key: 'set:location', title: 'Where the scout looks', text: 'Where the scout looks: Remote', value: 'Remote', source: 'Settings · Scout', edit: 'text', forget: true }]),
      T('What you told Ollie in chat', 'Chat replies look back at these. Forget removes the message.', state.chats.filter((c) => c.role === 'user').map((c) => ({ key: `chat:${c.id}`, text: c.text, source: 'Chat', at: c.at, forget: true }))),
    ] };
  },
  async knowsAction(op, key) { if (op === 'forget' && key.startsWith('chat:')) state.chats = state.chats.filter((c) => c.id !== key.slice(5)); changed(); return op === 'forget' ? 'Forgotten.' : 'Saved.'; },
  async ownerSave(o) { state.settings.owner = { ...o }; changed(); return 'Profile saved.'; },
  async getCoach() { return structuredClone(v2.coach); },
  async getScout() { return structuredClone(v2.scout); },
  async getUpgrade() { return structuredClone(v2.upgrade); },
  async getFleet() { return structuredClone(v2.fleet); },
  async getIdeas() { return structuredClone(ideas); },
  async ideaAdd(text) {
    if (ideas.proposals.some((w) => w.title === text)) return null;
    const w = { id: `i${++seq}`, n: ideas.proposals.length + 1, title: text, why: '', source: 'idea', status: 'proposed', createdAt: Date.now() };
    ideas.proposals.unshift(w); changed(); return w;
  },
  async ideaAction(id, op) { const i = ideas.proposals.findIndex((w) => w.id === id); if (i < 0) return false; if (op === 'park') ideas.proposals[i].status = 'parked'; else ideas.proposals.splice(i, 1); changed(); return true; },
  async getProjects() { return { at: now, current: v2.chatProject || null, projects: [
    { id: 'c:\\projects\\demo-app', key: 'c:\\projects\\demo-app', name: 'demo-app', path: 'C:\\projects\\demo-app', git: { branch: 'main', github: 'https://github.com/example/demo-app' }, memories: 2, lastAt: now - 3600e3,
      days: [0, 0, 1, 0, 2, 0, 0, 3, 1, 0, 4, 2, 5, 3], sessions: [{ id: '00000000-0000-4000-8000-000000000001', cwd: 'C:\\projects\\demo-app', title: 'Settings page', at: now - 3600e3 }],
      artifacts: [{ name: 'docs\\design.md', path: 'C:\\projects\\demo-app\\docs\\design.md', kind: 'docs', at: now - day }] },
    { id: 'c:\\users\\me\\projects\\home', key: 'c:\\users\\me\\projects\\home', name: 'home', path: 'C:\\Users\\me\\Projects\\home', git: null, memories: 5, lastAt: now - 40 * day, days: Array(14).fill(0), sessions: [], artifacts: [] }] }; },
  async projectAction(id, op) { if (op === 'chat') { v2.chatProject = id; changed(); return 'Chat moved.'; } return `mock ${op}`; },
  track(kind, name) { console.info('track', kind, name); },
  async getDayPlan() { return structuredClone(dayPlan); },
  async getLevels() { return { ...structuredClone(levels), motivation: levels.motivation.map((m) => ({ ...m, on: state.settings.motivation?.[m.key] !== false })) }; },
  async claimAdd({ kind, proof, title }) {
    if (!levels.kinds[kind] || !String(proof || '').trim()) return { error: 'A claim needs a kind and proof.' };
    levels.claims.unshift({ id: `cl${++seq}`, kind, title: title || levels.kinds[kind].label, tier: levels.kinds[kind].tier, proof: { type: 'url', value: proof }, verified: 'evidence', at: Date.now() });
    changed(); return `Claimed: ${title || levels.kinds[kind].label}.`;
  },
  async dayAction(op, id) {
    if (op === 'busy' || op === 'free') { dayPlan.kind = op; changed(); return op === 'busy' ? 'Lighter day.' : 'Added 1 task.'; }
    const t = dayPlan.day.tasks.find((x) => x.id === id);
    if (!t) return { error: 'That task is no longer on today’s list.' };
    if (op === 'hold') t.held = 15; else t.status = { done: 'done', skip: 'skipped', tomorrow: 'moved' }[op];
    changed(); return 'Done.';
  },
  async getRemote() { return { url: 'https://192.168.1.5:47821/app', fingerprint: '3F:A2:9C:11:7B:E0:44:D8', lan: true, running: true }; },
  async copyRemoteToken() { return 'Token copied. Paste it once on the phone or other computer.'; },
  async getConfig() { return structuredClone(config); },
  async getPlugins() { return structuredClone(plugins); },
  async calendarSignIn() { dayPlan.calendarState.login = { userCode: 'CAL12345', verificationUri: 'https://www.microsoft.com/link' }; changed(); },
  async calendarSignOut() { dayPlan.calendarState = { signedIn: false, login: null, error: '' }; changed(); },
  async getHub() {
    return { version: '0.1.0', hookOk: true, hotkey: 'Control+Space', paused: false, whatsapp: { present: true, connected: true },
      alarms: [{ id: 'a1', at: new Date(now + 90 * min).toISOString(), label: 'Stretch', fired: false }],
      glances: ['VS Code: dashboard.mjs open, no errors visible.', 'Blender: scene 2 render at 40%.'], installers: [{ name: 'Ollie-ffe0f72abcd1.exe', at: now - day }] };
  },
  // The rest of preload's calls, so every hub and companion button works in a browser preview.
  async commitmentAdd({ text, due }) { const c = { id: `k${++seq}`, n: seq, text, due: Date.parse(due) || now + day, status: 'open', level: 0, createdAt: Date.now() }; v2.coach.commitments.push(c); changed(); return c; },
  async commitmentSet(id, status) { Object.assign(v2.coach.commitments.find((c) => c.id === id) || {}, { status }); changed(); return true; },
  async focusStart(m, reason) { v2.coach.focus = { status: 'active', reason, endAt: Date.now() + m * min }; changed(); return true; },
  async focusEnd() { v2.coach.focus = null; changed(); return true; },
  async coachStandDown() { v2.coach.standingDown = true; changed(); return 'Standing down for 2 h.'; },
  async coachSetStopPhrase(t) { return String(t).trim().split(/\s+/).length >= 3 ? 'Custom stop phrase set.' : 'Use at least 3 words.'; },
  async coachSave(p) { state.settings.coach = { ...state.settings.coach, ...p }; changed(); return true; },
  async scoutRun() { return { started: true }; },
  async oppAction(id, op) { Object.assign(v2.scout.opportunities.find((o) => o.id === id) || {}, { status: op }); changed(); return `mock ${op}`; },
  async outboxAction(id, op) { Object.assign(v2.scout.outbox.find((d) => d.id === id) || {}, { status: op === 'approve' ? 'sent' : op === 'reject' ? 'rejected' : 'draft' }); changed(); return `mock ${op}`; },
  async wishAdd({ title }) { v2.upgrade.wishes.push({ id: `w${++seq}`, n: seq, title, why: '', source: 'user', status: 'queued', priority: 1, createdAt: Date.now() }); changed(); return `Wish added: ${title}`; },
  async wishAction(id, op) { return `mock ${op}`; },
  async upgradeAction(id, op) { return `mock ${op}: approval card made`; },
  async fleetAction(op) { return op === 'token' ? { token: 'mock-token' } : {}; },
  async getModels() { return { tiers: { fast: { label: 'Haiku', use: 'small jobs' } }, local: { chat: 'qwen3:8b' }, recent: [], counts: {} }; },
  async getGithub() { return { status: { loggedIn: true, account: 'octo' }, projects: [{ id: 'p1', name: 'my-app', path: 'C:\\projects\\my-app', createdAt: now - day }], repos: [{ name: 'demo-app', url: 'https://github.com/example/demo-app', isPrivate: true, updatedAt: new Date(now).toISOString() }] }; },
  async githubRefresh() { return true; },
  async projectNew({ name }) { return { name, path: `C:\\projects\\${name}` }; },
  async projectPublish() { return 'mock: private repo created'; },
  async openUrl(u) { console.info('openUrl', u); },
  petMove() {},
};
