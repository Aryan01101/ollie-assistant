// Hub pages: one function per route, live data in, HTML out (no DOM, so tests can run them).
// Agent, model, web and device text is untrusted: every value goes through esc().
import { esc, pct, hhmm, when, ago, MOODS, moodOf, moodClass, MAX_AGENTS, kindName, tasksBy, pendingCards, needsYou, activity,
  activeGoals, costSplit, timeline, radarDots, linePath, TITLES } from './hub-model.mjs';
import { prose } from '../prose.mjs'; // model text: escaped, then only **bold** and lists

// ---- design building blocks ----
// The last action's result or error, shown on whatever page is open (dashboard.mjs sets it before each render).
export const HEAD_MSG = { text: '' };
export const ic = (name, cls = '') => `<svg class="ic ${cls}" aria-hidden="true" viewBox="0 0 24 24"><use href="#i-${name}"/></svg>`;
const pill = (text, cls = '') => `<span class="pill ${cls}">${esc(text)}</span>`;
const attrs = (a = {}) => Object.entries(a).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
const btn = (label, a, cls = 'btn', icon = '') => `<button type="button" class="${cls}"${attrs(a)}>${icon ? ic(icon) : ''}${esc(label)}</button>`;
const link = (href, label, cls = 'btn', icon = '') => `<a href="${href}" class="${cls}">${icon ? ic(icon) : ''}${esc(label)}</a>`;
const item = ({ icon = 'checked', title, sub = '', tail = '', cls = '' }) =>
  `<div class="item ${cls}"><span class="glyph">${ic(icon)}</span><div><b>${esc(title)}</b>${sub !== '' ? `<small>${esc(sub)}</small>` : ''}</div><div class="tail">${tail}</div></div>`;
const card = (title, body, { pillHtml = '', cls = '' } = {}) => `<section class="card ${cls}"><div class="sectitle"><h2>${esc(title)}</h2>${pillHtml}</div>${body}</section>`;
// An empty list says what goes there and, when it can, offers the one action that fills it.
const empty = (text, action = '') => `<div class="empty"><p class="caption">${esc(text)}</p>${action ? `<div class="actions">${action}</div>` : ''}</div>`;
// "1 device", "2 devices".
export const plural = (n, one, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;
const tokensText = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k tokens` : plural(n, 'token'));
// Secondary actions behind one "More" button: a <details> menu, so clicks still reach the delegated handlers.
const more = (items, label = 'More') => (items.filter(Boolean).length ? `<details class="menu"><summary class="btn">${esc(label)}</summary><div class="menulist">${items.filter(Boolean).join('')}</div></details>` : '');
const notConnected = (what) => `<p class="caption">${esc(what)} is not connected yet, so there is nothing live to show here.</p>`;
// Pages behind a config.json feature switch: when it is off, the page says so in one line instead of showing an empty stream.
const FEATURE_OF = { mind: 'mind', thoughtlog: 'mind', coach: 'coach', promise: 'coach', report: 'coach', plan: 'dayplan', levels: 'levels', motivation: 'levels',
  scout: 'scout', outreach: 'scout', inbox: 'scout', upgrades: 'upgrade', lab: 'upgrade', fleet: 'fleet', distribution: 'fleet', mail: 'mail', whatsapp: 'whatsapp',
  github: 'github', projects: 'projects', plugins: 'plugins' };
const offPage = (route, render) => (D, ui) => {
  const f = FEATURE_OF[route];
  if (!f || D?.config?.features?.[f] !== false) return render(D, ui);
  return head(TITLES[route] || route, 'settings') + `<p class="caption">Turned off in config.json (features.${esc(f)}).</p>`;
};
const head = (title, icon, actions = '', back = '') => `${HEAD_MSG.text ? `<p class="caption pagemsg" role="status">${esc(HEAD_MSG.text)}</p>` : ''}<div class="pageheading"><div>${back ? `<a href="#${back[0]}" class="backlink">${ic('arrow')}${esc(back[1])}</a>` : ''}<h1>${ic(icon)}${esc(title)}</h1></div><div class="actions">${actions}</div></div>`;
const choices = (name, opts, sel, label) => `<div class="choices" role="group" aria-label="${esc(label)}">${opts.map(([v, l]) =>
  `<label><input type="radio" name="${name}" value="${esc(v)}" data-pick="${name}"${v === sel ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
// A real switch: the checkbox keeps the change handlers, role/aria-checked expose the state, the name is the setting.
const toggle = (on, a, name) => `<label class="switch"><input type="checkbox" role="switch" aria-checked="${on ? 'true' : 'false'}" aria-label="${esc(name)}"${on ? ' checked' : ''}${attrs(a)}><span class="track" aria-hidden="true"></span><span class="state" aria-hidden="true">${on ? 'On' : 'Off'}</span></label>`;
export const pet = (mood, cls = 'mini') => `<span class="${cls}"><span class="pet ${moodClass(mood)}" aria-hidden="true"><span class="gel"><b class="glint"></b><b class="cheeks"></b><b class="pupil"></b><b class="pupil r"></b><b class="mouth"></b></span></span></span>`;
const GOAL_ICONS = ['work', 'box', 'learn', 'bulb', 'chart', 'mic'];
const GOAL_COLORS = ['var(--green-11)', 'var(--accent-11)', 'var(--accent-10)', 'var(--violet-11)', 'var(--amber-11)', 'var(--red-11)'];
export const goalRing = (g, i) => `<a class="goalbtn" href="#goal" data-goal="${esc(g.id)}" title="${esc(g.title)}"><span class="goal" style="--p:${pct(g.progress)};--gl:${GOAL_COLORS[i % 6]}" aria-label="${esc(g.title)}, ${pct(g.progress)} percent">
  <span class="arc"><svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="36" pathLength="100"/><circle cx="40" cy="40" r="36" pathLength="100"/></svg>${ic(GOAL_ICONS[i % 6])}</span>
  <strong class="trunc">${esc(g.title)}</strong><b>${pct(g.progress)}%</b></span></a>`;
const bigscore = (n, unit) => `<span class="bigscore" style="--progress:${pct(n)}%"><b>${esc(n ?? '–')}<small>${esc(unit)}</small></b></span>`;
const STATUS_ICON = { done: 'checked', failed: 'alert', stopped: 'stop', working: 'live', planned: 'clock', needs_you: 'alert' };
const LEVELS = ['Pet bubble', 'Bounce', 'Notification', 'WhatsApp', 'Focus block'];
const LEVEL_NOTE = ['A small reminder above the pet.', 'Ollie bounces to catch your eye.', 'Windows shows the promise and deadline.', 'A WhatsApp reminder goes to your phone.', 'A focus block closes the games on your block list.'];

export function journalRows(entries = []) {
  const ICON = { thought: 'mind', action: 'spark', refused: 'alert', skipped: 'clock', mood: 'smile' };
  return entries.map((e) => {
    const kind = Object.hasOwn(ICON, e.kind) ? e.kind : 'thought';
    const act = e.action?.name ? ` · ${esc(e.action.name)}${e.result ? ` → ${esc(e.result)}` : ''}` : '';
    return `<div class="entry ${kind === 'refused' || kind === 'skipped' ? 'warn' : kind === 'action' ? 'ok' : ''}"><time>${esc(hhmm(e.at))}</time>${ic(ICON[kind])}<div><b>${esc(e.text)}</b><small>${esc(kind)}${act}</small></div></div>`;
  }).join('');
}

// ---- Mind ----
function mind(D) {
  if (!D.mind) return head('Mind', 'mind') + notConnected('The mind stream');
  const m = D.mind, mood = moodOf(m), cfg = D.state?.settings?.mind || {};
  const thoughts = (m.journal || []).filter((e) => e.kind === 'thought');
  // Only the readouts that have data: no "– min" placeholders.
  const cadence = [cfg.heartbeatMin != null && `every ${cfg.heartbeatMin} min at the PC`, cfg.awayHeartbeatMin != null && `every ${cfg.awayHeartbeatMin} min away`].filter(Boolean).join(', ');
  const line = (label, value, extra = '') => (value ? `<div class="summaryline"><div><small>${label}</small><b>${esc(value)}</b></div>${extra}</div>` : '');
  return head('Mind', 'mind', more([link('#thoughtlog', 'Open journal', 'link', 'file'), link('#chat', 'Open chat', 'link', 'chat')]) + btn('Think now', { act: 'think' }, 'cta', 'spark'))
    + `<div class="split">${card('Thought cycle', `<div class="figure tinyart"><div class="portrait">${pet(mood)}</div></div>
      <div class="readouts">${line('Next thought', m.nextBeatAt && hhmm(m.nextBeatAt), `<strong>${esc(ago(Math.max(0, m.nextBeatAt - D.now)))}</strong>`)}
      ${line('Last thought', m.lastBeatAt && hhmm(m.lastBeatAt))}${line('Thinks', cadence)}
      ${m.nextBeatAt || m.lastBeatAt || cadence ? '' : empty('No thought cycle yet. Ollie starts one when the mind stream is on.', btn('Think now', { act: 'think' }, 'link'))}</div>
      <div class="sectitle"><h2>Mood</h2>${pill(mood.replace('_', ' '), 'mint')}</div>
      <div class="choices moods" role="group" aria-label="Moods (set by Ollie)">${MOODS.map((x) => `<label><input type="radio" name="mood" disabled${x === mood ? ' checked' : ''}><span>${pet(x)}${esc(x.replace('_', ' '))}</span></label>`).join('')}</div>`,
    { pillHtml: pill(D.state?.away ? 'Away' : 'At PC', D.state?.away ? '' : 'mint') })}
    <div class="pile">${card('Latest thought', thoughts[0] ? `<div class="bub">${prose(thoughts[0].text)}</div><small>${esc(when(thoughts[0].at))}</small>` : empty('Ollie’s latest thought shows here after its next cycle.', btn('Think now', { act: 'think' }, 'link')))}
    ${card('Journal', journalRows((m.journal || []).slice(0, 6)) || empty('Thoughts, actions and mood changes are logged here.', btn('Think now', { act: 'think' }, 'link')), { cls: 'journalcard', pillHtml: link('#thoughtlog', 'Open full journal', 'link') })}
    ${card('Working memory', item({ icon: 'lock', title: 'Private journal', sub: `${plural((m.journal || []).length, 'recent entry', 'recent entries')}, stored on this PC`, tail: pill('Local', 'mint') })
      + item({ icon: 'coach', title: 'Goals', sub: `${activeGoals(D).filter((g) => g.status === 'active').length} active`, tail: link('#coach', 'Open goals', 'link') }))}</div></div>`;
}

function thoughtlog(D) {
  const j = D.mind?.journal || [];
  const days = new Map();
  for (const e of j) { const k = new Date(e.at).toDateString(); days.set(k, [...(days.get(k) || []), e]); }
  return head('Journal', 'file', btn('Think now', { act: 'think' }, 'cta', 'spark'), ['mind', 'Mind'])
    + ([...days].map(([d, es]) => card(d, journalRows(es), { pillHtml: pill(plural(es.length, 'entry', 'entries')) })).join('') || card('Journal', empty('Every thought and action Ollie takes is listed here by day.', btn('Think now', { act: 'think' }, 'link'))));
}

// ---- What Ollie knows: every fact that shapes Ollie, where it came from, with Edit and Forget where the owner allows ----
function knowsRow(i) {
  const editLink = i.edit?.startsWith('#') ? (i.edit === '#goal' ? `<a href="#goal" class="link" data-goal="${esc(i.key.slice(5))}">Edit</a>` : link(i.edit, 'Edit', 'link')) : '';
  const editForm = ['text', 'lines'].includes(i.edit) ? `<details><summary>Edit: ${esc(i.title)}</summary><div class="more"><form data-form="knowsEdit" data-key="${esc(i.key)}"><label class="field">${esc(i.title)}${i.edit === 'lines'
    ? `<textarea name="value" rows="4" maxlength="4000">${esc(String(i.value).split(', ').join('\n'))}</textarea>` : `<input name="value" maxlength="80" value="${esc(i.value)}" autocomplete="off">`}</label><div class="actions"><button class="btn">Save</button></div></form></div></details>` : '';
  const forget = i.forget ? more([btn(i.key.startsWith('goal:') ? 'Drop this goal' : i.key.startsWith('set:') ? 'Back to the default' : 'Forget for good', { act: 'knows', op: 'forget', key: i.key }, 'link', 'close')], 'Forget') : '';
  return item({ icon: i.locked ? 'lock' : 'file', title: i.text, sub: `${i.source}${i.at ? ` · ${when(i.at)}` : ''}`, tail: i.locked ? pill('Read-only') + editLink : editLink + forget }) + editForm;
}
function knows(D) {
  const K = D.knows;
  if (!K) return head('What Ollie knows', 'lock', '', ['mind', 'Mind']) + notConnected('The memory view');
  const o = K.owner || {};
  const profile = card('Your profile', `<form data-form="owner"><label class="field">Name<input name="name" maxlength="80" value="${esc(o.name)}" autocomplete="name"></label>
    <label class="field">GitHub login<input name="github" maxlength="40" value="${esc(o.github || K.ghLogin || '')}" autocomplete="off" spellcheck="false" pattern="@?[A-Za-z0-9\\-]{1,39}"></label>
    <label class="field">Timezone<input name="timezone" maxlength="60" value="${esc(o.timezone)}" placeholder="Europe/London" autocomplete="off" spellcheck="false"></label>
    <p class="caption">${!o.github && K.ghLogin ? 'GitHub login filled in from your gh sign-in; Save keeps it. ' : ''}The level checks use your GitHub login and name to tell your merged PRs and other claims from others’. Empty timezone uses this PC’s.</p>
    <div class="actions"><button class="cta">${ic('check')}Save profile</button></div></form>`, { pillHtml: pill('On this PC', 'mint') });
  const groups = (K.groups || []).map((g) => card(g.title, `<p class="caption">${esc(g.note)}</p>${g.items.map(knowsRow).join('')}`, { pillHtml: pill(String(g.items.length)) }));
  return head('What Ollie knows', 'lock', link('#mind', 'Mind', 'btn', 'mind'), ['mind', 'Mind'])
    + `<div class="pile"><div class="split">${profile}${groups[0] || ''}</div>${groups.slice(1).join('')}</div>`;
}

// Chat is split by project (none = General); a reply that borrowed another project's knowledge says which.
function chat(D) {
  const P = D.projects || {}, cur = P.current || null;
  const curName = (P.projects || []).find((p) => p.id === cur)?.name || 'General';
  const msgs = [...(D.state?.chats || [])].filter((m) => (m.project || null) === cur).sort((a, b) => a.at - b.at).slice(-60);
  const picker = `<label class="field">Project<select data-chatproj>${[['', 'General'], ...(P.projects || []).map((p) => [p.id, p.name])].map(([v, l]) => `<option value="${esc(v)}"${(v || null) === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const src = (m) => (m.sources?.length ? `<small class="src">${ic('folder')}From ${esc(m.sources.join(', '))}</small>` : '');
  // Plain labels; the value is what goes into the box (the pc commands still work as typed).
  const ASK = [["What's running?", "What's running?"], ["What's due next?", "What's due next?"], ['Show my open promises', 'pc promises'], ['Summarise my latest mail', 'pc mail']];
  return head('Chat', 'chat', more([link('#projects', 'Open projects', 'link', 'folder'), link('#thoughtlog', 'Open journal', 'link', 'file'), btn('Think now', { act: 'think' }, 'link', 'spark')]))
    + `<div class="split narrow">${card('Ask Ollie', `<div class="figure tinyart"><div class="portrait">${pet(moodOf(D.mind))}</div></div>${picker}
      <div class="choices vertical" role="group" aria-label="Suggested questions">${ASK.map(([l, q]) => `<label><input type="radio" name="ask" data-ask="${esc(q)}"><span>${esc(l)}</span></label>`).join('')}</div>
      <p class="caption">Each project keeps its own conversation. Ollie looks in this project first and in others only when they clearly help, and says where that came from. The WhatsApp commands work here too.</p>`)}
    ${card(cur ? `Conversation · ${curName}` : 'Conversation', `<div class="convo">${msgs.map((m) => `<div class="bub${m.role === 'user' ? ' me' : ''}">${m.role === 'user' ? esc(m.text) : prose(m.text)}${src(m)}<small>${esc(when(m.at))}</small></div>`).join('') || empty('Your conversation with Ollie shows here. Ask anything; missions it starts show up on the board.')}</div>
      <form data-form="chat"><label class="field">Message<textarea name="text" rows="3" placeholder="Write to Ollie… (Enter sends, Shift+Enter for a new line)" required></textarea></label><div class="actions"><button class="cta">${ic('send')}Send</button></div></form>`,
    { pillHtml: msgs.length ? pill(plural(msgs.length, 'message')) : '' })}</div>`;
}

// ---- Projects (inside Chat): folders, git repos and Claude Code sessions found by the read-only scan ----
const ART_ICON = { docs: 'file', pages: 'code', images: 'smile', data: 'chart', decks: 'publish', media: 'mic', bundles: 'box' };
function projTile(p, cur) {
  const max = Math.max(1, ...(p.days || []));
  const strip = `<span class="strip" role="img" aria-label="Claude Code sessions per day, last 14 days: ${esc((p.days || []).join(', '))}">${(p.days || []).map((n) => `<i style="--h:${pct((n / max) * 100)}%"${n ? '' : ' class="none"'}></i>`).join('')}</span>`;
  const a = (op, extra = {}) => ({ act: 'proj', op, id: p.id, ...extra });
  const kinds = {};
  for (const f of p.artifacts || []) (kinds[f.kind] ||= []).push(f);
  const sessions = p.sessions || [];
  return `<section class="card proj${p.id === cur ? ' on' : ''}"><div class="sectitle"><h2>${ic(p.git ? 'code' : 'folder')}${esc(p.name)}</h2>${p.git?.branch ? pill(p.git.branch) : ''}${p.id === cur ? pill('In chat', 'mint') : ''}</div>
    <p class="caption path">${esc(p.path)}</p>${strip}
    <p class="caption">${esc(`${sessions.length} Claude chat${sessions.length === 1 ? '' : 's'} · ${(p.artifacts || []).length} artifacts · ${p.memories || 0} memory notes${p.lastAt ? ` · active ${when(p.lastAt)}` : ''}`)}</p>
    <div class="actions">${btn('Open folder', a('folder'), 'btn', 'folder')}${p.git?.github ? btn('Open on GitHub', a('github'), 'link', 'publish') : ''}${p.id === cur ? '' : btn('Chat here', a('chat'), 'link', 'chat')}</div>
    ${sessions.length ? `<details><summary>Claude Code chats (${sessions.length})</summary><div class="more">${sessions.map((s) => item({ icon: 'chat', title: s.title, sub: `${when(s.at)} · ${s.cwd}`, tail: btn('Resume', a('resume', { sid: s.id }), 'btn', 'cmd') })).join('')}</div></details>` : ''}
    ${Object.keys(kinds).length ? `<details><summary>Artifacts (${(p.artifacts || []).length})</summary><div class="more">${Object.entries(kinds).map(([k, fs]) => `<h3>${ic(ART_ICON[k] || 'file')}${esc(k)} (${fs.length})</h3>${fs.map((f) => item({ icon: ART_ICON[k] || 'file', title: f.name, sub: when(f.at), tail: btn('Open', { act: 'open', path: f.path }, 'btn') })).join('')}`).join('')}</div></details>` : ''}</section>`;
}
function projectsPage(D) {
  const P = D.projects;
  const head_ = head('Projects', 'folder', btn('Scan again', { act: 'proj', op: 'rescan' }, 'btn', 'refresh') + link('#chat', 'Open chat', 'cta', 'chat'), ['chat', 'Chat']);
  if (!P) return `${head_}${card('Projects', empty('Scanning your project folders and Claude Code chats…'))}`;
  const list = P.projects || [], recent = list.filter((p) => D.now - p.lastAt < 14 * 864e5);
  const grid = (ps) => `<div class="projgrid">${ps.map((p) => projTile(p, P.current)).join('')}</div>`;
  return `${head_}<p class="caption">${esc(`${list.length} projects from your projects folder, the folders in config.json (folders.projectRoots) and ${list.reduce((n, p) => n + (p.sessions?.length || 0), 0)} Claude Code chats. Scanned ${when(P.at)}; nothing in these folders is changed.`)}</p>
    ${recent.length ? `<h2 class="grouphead">Active in the last 14 days</h2>${grid(recent)}` : ''}
    ${list.length > recent.length ? `<details${recent.length ? '' : ' open'}><summary>Quieter projects (${list.length - recent.length})</summary>${grid(list.filter((p) => !recent.includes(p)))}</details>` : ''}
    ${list.length ? '' : card('Projects', empty('Folders, git repos and Claude Code chats from your projects folder and the folders in config.json (folders.projectRoots) show here.', btn('Scan again', { act: 'proj', op: 'rescan' }, 'link', 'refresh')))}`;
}

// ---- Missions ----
function taskRow(t, open = false) {
  const live = ['working', 'planned', 'needs_you'].includes(t.status);
  const time = t.startedAt ? ago((t.endedAt || Date.now()) - t.startedAt) : '';
  return `<details name="mission"${open ? ' open' : ''}><summary>${item({ icon: STATUS_ICON[t.status] || 'clock', title: `#${t.n} ${t.title}`, sub: `${t.kind}${t.gpu ? ' · GPU' : ''}${t.model ? ` · ${t.model}` : ''} · ${t.status.replace('_', ' ')}`, tail: esc(time), cls: t.status === 'done' ? 'ok' : ['failed', 'stopped', 'needs_you'].includes(t.status) ? 'warn' : '' })}</summary>
    <div class="more"><p class="caption">${esc(t.status === 'working' ? t.progress : t.result || t.progress || 'No output yet.')}</p><div class="actions">
    ${live ? btn('Stop', { act: 'stop', id: t.id }) : ''}${['failed', 'stopped'].includes(t.status) ? btn('Retry', { act: 'retry', id: t.id }) : ''}
    ${t.cwd ? btn('Open folder', { act: 'open', path: t.cwd }, 'btn', 'folder') : ''}</div></div></details>`;
}

function pods(D) {
  const working = tasksBy(D, 'working', 'needs_you'); // a task waiting for approval still holds its slot
  // HTML, not SVG, so long titles get a CSS ellipsis and the full text as a tooltip.
  return `<ul class="podgrid" aria-label="${working.length} of ${MAX_AGENTS} agent slots working">${Array.from({ length: MAX_AGENTS }, (_, i) => {
    const t = working[i], text = t ? (t.status === 'needs_you' ? 'Waiting for you' : t.title) : 'Free';
    return `<li class="pod${t ? (t.status === 'needs_you' ? ' wait' : ' busy') : ''}"${t ? ` title="${esc(t.title)}"` : ''}><b>Agent ${i + 1}</b><small class="trunc">${esc(text)}</small></li>`;
  }).join('')}</ul>`;
}

function missions(D, ui) {
  const a = activity(D), working = tasksBy(D, 'working', 'needs_you');
  const view = ui.missionView || 'working';
  const lists = {
    working: tasksBy(D, 'working', 'needs_you'), planned: tasksBy(D, 'planned'),
    failed: tasksBy(D, 'failed', 'stopped'), history: tasksBy(D, 'done', 'failed', 'stopped').sort((x, y) => (y.endedAt || 0) - (x.endedAt || 0)).slice(0, 30),
  };
  const q = (ui.missionQuery || '').toLowerCase();
  const hist = (D.state?.missions || []).filter((m) => !q || `${m.text} ${m.summary}`.toLowerCase().includes(q)).sort((x, y) => y.createdAt - x.createdAt).slice(0, 25);
  return head('Missions', 'missions', link('#approvals', 'Approvals', 'btn', 'bell') + link('#new', 'New mission', 'cta', 'spark'))
    + `<div class="pile">${card('Agent slots', `${pods(D)}
      ${working.length ? `${item({ icon: 'live', title: a.title, sub: a.detail, tail: a.total ? `${a.done} / ${a.total} tasks` : '' })}${a.total ? `<span class="meter"><b style="width:${pct((a.done / a.total) * 100)}%"></b></span>` : ''}`
        : item({ icon: D.state?.paused ? 'pause' : 'checked', title: D.state?.paused ? 'Paused' : 'No active missions', sub: D.state?.paused ? 'New tasks wait until you resume.' : 'Start one with New mission or from the quick bar.', cls: D.state?.paused ? 'warn' : '' })}
      <div class="actions">${btn(D.state?.paused ? 'Resume' : 'Pause all', { act: 'pause' }, 'btn', 'pause')}${working.length ? btn('Stop all', { act: 'stop', id: 'all' }, 'btn', 'stop') : ''}</div>`,
    { pillHtml: pill(`${working.length} of ${MAX_AGENTS} working`, working.length ? 'mint' : '') })}
    <div class="split wide">${card('Mission board', `${choices('missionView', [['working', `Working · ${lists.working.length}`], ['planned', `Planned · ${lists.planned.length}`], ['failed', `Failed · ${lists.failed.length}`], ['history', 'History']], view, 'Board view')}
      ${lists[view].map((t, i) => taskRow(t, i === 0 && view === 'working')).join('') || empty({ working: 'Tasks agents are running right now show here.', planned: 'Tasks waiting for a free agent slot show here.', failed: 'Failed or stopped tasks show here so you can retry them.', history: 'Finished tasks show here.' }[view], link('#new', 'Start a mission', 'link', 'spark'))}`)}
    ${card('Mission history', `<label class="field">Search<input data-input="missionQuery" value="${esc(ui.missionQuery || '')}" placeholder="Search missions…"></label>
      ${hist.map((m) => item({ icon: m.status === 'done' ? 'checked' : m.status === 'failed' ? 'alert' : 'missions', title: m.text, sub: `${m.status} · ${m.source} · ${when(m.createdAt)}`, cls: m.status === 'done' ? 'ok' : m.status === 'failed' ? 'warn' : '' })).join('') || (q ? empty(`No missions match “${ui.missionQuery}”.`) : empty('Every mission you start, from here, chat or WhatsApp, is kept here.', link('#new', 'Start a mission', 'link', 'spark')))}`)}</div></div>`;
}

function newMission() {
  const T = [['Research a topic', 'Research '], ['Test a change in a folder', 'In the folder C:\\projects\\demo, test '], ['Custom', '']];
  return head('New mission', 'spark', link('#missions', 'Mission board'), ['missions', 'Missions'])
    + `<div class="split narrow">${card('Choose a starting point', `<div class="choices vertical" role="group" aria-label="Templates">${T.map(([l, t]) => `<label><input type="radio" name="tpl" data-tpl="${esc(t)}"><span>${esc(l)}</span></label>`).join('')}</div>`)}
    ${card('Mission brief', `<form data-form="mission"><label class="field">Instructions<textarea name="text" rows="5" required placeholder="What should Ollie do?"></textarea></label>
      <div class="actions"><button class="cta">${ic('spark')}Start mission</button>${link('#missions', 'View planned work', 'link')}</div>
      <p class="caption">This starts a real mission: Ollie plans it and runs up to ${MAX_AGENTS} agents. Risky steps still ask you first.</p></form>`)}</div>`;
}

function activityPage(D) {
  const ev = timeline(D, 60);
  return head('Activity', 'live', link('#missions', 'Missions', 'btn', 'missions'))
    + card('Everything Ollie did', ev.map((e) => `<div class="entry ${e.kind}"><time>${esc(hhmm(e.at))}</time>${ic(e.kind === 'ok' ? 'checked' : e.kind === 'warn' ? 'alert' : 'clock')}<div><b>${esc(e.text)}</b><small>${esc(when(e.at))}</small></div></div>`).join('') || empty('Missions, approvals and finished tasks are listed here as they happen.', link('#new', 'Start a mission', 'link', 'spark')), { pillHtml: ev.length ? pill(plural(ev.length, 'event')) : '' });
}

// ---- Coach ----
function goalPage(D, ui) {
  // All statuses: a goal just saved as done or dropped stays on screen instead of switching to another one.
  const goals = D.mind?.goals || [], found = goals.findIndex((g) => g.id === ui.goal), i = found >= 0 ? found : (ui.goal ? -1 : 0), g = goals[i];
  if (!g) return head('Goal', 'coach', '', ['coach', 'Coach']) + card('Goal', goals.length ? empty('That goal is gone. Pick another on the Coach page.', link('#coach', 'Open goals', 'link'))
    : empty('Your goals show here. Ollie seeds them from its identity notes, or you can ask for one in chat.', link('#chat', 'Ask in chat', 'link', 'chat')));
  return head(g.title, GOAL_ICONS[i % 6], link('#coach', 'All goals'), ['coach', 'Coach'])
    + `<div class="split">${card('Progress', `<div class="figure largegoal">${goalRing(g, i)}</div>`, { pillHtml: pill(g.due ? `due ${g.due}` : g.status) })}
    ${card('Edit goal', `<form data-form="goal" data-id="${esc(g.id)}"><label class="field">Title<input name="title" value="${esc(g.title)}" required maxlength="200"></label>
      <label class="field">Due<input name="due" type="date" value="${esc(g.due || '')}"></label><label class="field">Progress %<input name="progress" type="number" min="0" max="100" value="${pct(g.progress)}"></label>
      <label class="field">Status<select name="status">${['active', 'done', 'dropped'].map((s) => `<option${s === g.status ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      <label class="field">Notes<textarea name="notes" rows="3">${esc(g.notes || '')}</textarea></label><div class="actions"><button class="cta">Save goal</button></div></form>`)}</div>`;
}

function coach(D) {
  if (!D.coach) return head('Coach', 'coach') + notConnected('The coach stream');
  const c = D.coach, open = (c.commitments || []).filter((x) => x.status === 'open');
  const f = c.focus?.status === 'active' ? c.focus : null;
  const q = c.quietHours || [23, 7];
  const byLevel = LEVELS.map((_, i) => open.filter((x) => (x.level || 0) === i + 1).length);
  return head('Coach', 'coach', more([link('#report', 'Daily report', 'link', 'file')]) + link('#promise', 'Make a promise', 'cta', 'check'))
    + `<div class="pile"><div class="split">${card('Goals', `<div class="minigoals">${activeGoals(D).slice(0, 6).map(goalRing).join('') || empty('Your goals show here as progress rings you set yourself.', link('#chat', 'Ask Ollie for a goal', 'link', 'chat'))}</div>`, { pillHtml: pill('Progress from your tasks') })}
    ${card('Due next', open.slice(0, 6).map((x) => `<div class="promisecheck"><span>#${esc(x.n)} ${esc(x.text)}<small>due ${esc(when(x.due))} · ${esc(x.source)}${x.level ? ` · ${esc(LEVELS[x.level - 1] || 'escalated')}` : ''}</small></span>
      ${btn('Mark done', { act: 'commit', id: x.id, status: 'done' })}${btn('Drop', { act: 'commit', id: x.id, status: 'dropped' }, 'link')}</div>`).join('') || empty('Promises you make show here with their deadline.', link('#promise', 'Make a promise', 'link', 'check'))
      , { pillHtml: pill(`${c.summary?.dueToday ?? 0} due today`, c.summary?.dueToday ? 'amber' : '') })}</div>
    ${card('How Ollie reminds you', `<p class="caption">Each missed deadline moves a promise one step down this list. Quiet hours and the stop phrase pause all of it.</p>
      <ol class="steps">${LEVELS.map((l, i) => `<li class="${byLevel[i] ? 'on' : ''}"><div><b>${esc(l)}</b><small>${esc(LEVEL_NOTE[i])}</small></div>${byLevel[i] ? pill(`${byLevel[i]} open`, 'amber') : ''}</li>`).join('')}
      <li><div><b>Daily report</b><small>A summary of promised versus done at ${esc(String(c.dailyReportHour ?? 21))}:00.</small></div></li></ol>
      <div class="actions">${item({ icon: 'moon', title: 'Quiet hours', sub: `${String(q[0]).padStart(2, '0')}:00 – ${String(q[1]).padStart(2, '0')}:00` })}
      ${c.standingDown ? pill(`Standing down until ${hhmm(c.stopUntil)}`, 'amber') : btn('Stand down 2 h', { act: 'standdown' }, 'btn', 'pause')}${link('#settings', 'Change quiet hours', 'link')}</div>`,
    { pillHtml: c.standingDown ? pill('Nudges paused', 'amber') : pill(c.enabled === false ? 'Coach off' : 'Active', c.enabled === false ? '' : 'mint') })}
    ${card('Focus block', f ? `${item({ icon: 'clock', title: f.reason, sub: `until ${hhmm(f.endAt)} · closed: ${(f.killed || []).map((k) => k.name).join(', ') || 'nothing yet'}` })}<div class="actions">${btn('End focus', { act: 'focusEnd' })}</div>`
      : `<form data-form="focus" class="actions"><label class="field">Minutes<input name="min" type="number" min="1" max="480" value="${esc(c.focusMin ?? 60)}"></label><button class="btn">Start focus</button></form>`)}
    ${card('This week', item({ icon: 'checked', title: `${c.summary?.doneThisWeek ?? 0} promises kept`, cls: 'ok' }) + item({ icon: 'alert', title: `${c.summary?.missedThisWeek ?? 0} missed`, cls: c.summary?.missedThisWeek ? 'warn' : '' }))}</div>`;
}

function promise(D, ui) {
  return head('New promise', 'check', link('#coach', 'Promises'), ['coach', 'Coach'])
    + `<div class="split">${card('Make a promise', `<form data-form="promise"><label class="field">I will…<input name="text" maxlength="200" required placeholder="Finish the proposal outline"></label>
      <label class="field">By when<input name="due" required placeholder="today, tomorrow, friday, in 2 h, at 5pm, 2027-01-31"></label>
      <div class="actions"><button class="cta">${ic('check')}Make promise</button></div></form>`)}
    ${card('How Ollie holds you to it', LEVELS.map((l, i) => item({ icon: ['smile', 'spark', 'bell', 'phone', 'lock'][i], title: `${i + 1} · ${l}`, sub: LEVEL_NOTE[i] })).join(''))}</div>`;
}

function report(D) {
  if (!D.coach) return head('Daily report', 'file', '', ['coach', 'Coach']) + notConnected('The coach stream');
  const c = D.coach, start = new Date(D.now).setHours(0, 0, 0, 0), end = start + 864e5;
  const inDay = (t) => t >= start && t < end;
  const today = (c.commitments || []).filter((x) => inDay(x.due) || inDay(x.createdAt) || inDay(x.doneAt));
  const done = today.filter((x) => x.status === 'done' && inDay(x.doneAt ?? x.due)).length;
  return head('Daily report', 'file', link('#coach', 'Promises'), ['coach', 'Coach'])
    + `<div class="split">${card(`Today · ${c.dailyReportHour ?? 21}:00`, `<div class="reportmark"><b>${done}</b> / ${today.length}<small>promises kept</small></div>${c.report ? prose(c.report) : empty(`Today’s report is written at ${c.dailyReportHour ?? 21}:00.`)}`)}
    ${card('Promised vs done', today.map((x) => item({ icon: x.status === 'done' ? 'checked' : 'clock', title: x.text, sub: when(x.due), tail: pill(x.status, x.status === 'done' ? 'mint' : x.status === 'open' ? 'amber' : ''), cls: x.status === 'done' ? 'ok' : '' })).join('') || empty('Promises due, made or kept today show here.', link('#promise', 'Make a promise', 'link', 'check')))}</div>`;
}

// ---- Daily tasks (Home's Today card, the companion, Coach > Plan): a list per day, not a timetable ----
const DAY_KIND = { free: 'Free day', normal: 'Normal day', busy: 'Busy day' };
const DAY_DONE = { done: ['Done', 'mint'], skipped: ['Skipped', ''], moved: ['Tomorrow', ''] };
// Same wording as core/dayplan.mjs aboutTime (that module reads node files, so the browser can't import it).
export const aboutTime = (m) => (m < 60 ? `${Math.max(0, Math.round(m))} min` : `${Math.floor(Math.round(m / 30) / 2)}${Math.round(m / 30) % 2 ? '½' : ''} h`);
const dayDate = (ms, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(ms).toLocaleDateString('en-GB', o);
function dayTask(t) {
  const a = (op) => ({ act: 'day', op, id: t.id });
  const closed = DAY_DONE[t.status];
  const tail = closed ? pill(closed[0], closed[1]) : btn('Done', a('done'), 'btn', 'check') + btn('Skip', a('skip'), 'link') + btn('Tomorrow', a('tomorrow'), 'link')
    + (t.held ? pill(`Promise #${t.held}`, 'amber') : more([btn('Hold me to it', a('hold'), 'link', 'coach')], 'More'));
  return item({ icon: t.status === 'done' ? 'checked' : t.commitmentId ? 'clock' : 'spark', title: t.title,
    sub: `${aboutTime(t.minutes)} · ${t.why}`, tail, cls: `daytask ${t.status === 'done' ? 'ok' : closed ? 'muted' : ''}` });
}
export function todayCard(D) {
  const P = D.day;
  if (!P) return '';
  const tasks = P.day?.tasks || [], left = tasks.filter((t) => t.status === 'open');
  const mins = left.reduce((n, t) => n + t.minutes, 0);
  const summary = tasks.length ? `${plural(tasks.length, 'task')} · ${left.length ? `about ${aboutTime(mins)} left` : 'all done'}` : '';
  const toggles = `<div class="actions">${P.kind === 'busy' ? '' : btn('I’m busy today', { act: 'day', op: 'busy' }, 'btn', 'pause')}${btn('I have free time', { act: 'day', op: 'free' }, 'btn', 'spark')}</div>`;
  // The morning plan ("pc when ..."): a time is reminded by a bubble; a cue is only shown here.
  const pl = P.day?.plan, said = pl?.cue || (pl?.at ? new Date(pl.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
  const body = tasks.length ? `${said ? `<p class="caption dayplan">You said: ${esc(said)}</p>` : ''}<div class="daylist">${tasks.map(dayTask).join('')}</div>${toggles}`
    : P.quiet && !P.day ? empty('Quiet hours. Today’s tasks are made when they end.')
    : empty('Nothing planned for today. Tasks toward your goals and promises show up here each morning.', btn('I have free time', { act: 'day', op: 'free' }, 'link', 'spark'));
  return card('Today', `<p class="caption">${esc([dayDate(D.now), summary].filter(Boolean).join(' · '))}</p>${body}`, { pillHtml: pill(DAY_KIND[P.kind] || 'Today', P.kind === 'free' ? 'mint' : P.kind === 'busy' ? 'amber' : ''), cls: 'todaycard' });
}

function plan(D) {
  const P = D.day;
  if (!P) return head('Plan', 'chart', '', ['coach', 'Coach']) + notConnected('The day planner');
  const week = P.week || [];
  return head('Plan', 'chart', link('#home', 'Today’s tasks', 'btn', 'home'), ['coach', 'Coach'])
    + `<div class="split">${card('The coming week', week.map((w, i) => item({ icon: w.kind === 'busy' ? 'clock' : w.kind === 'free' ? 'smile' : 'spark',
      title: i === 0 ? `Today · ${dayDate(Date.parse(`${w.date}T12:00:00`), { weekday: 'long', day: 'numeric', month: 'short' })}` : dayDate(Date.parse(`${w.date}T12:00:00`), { weekday: 'long', day: 'numeric', month: 'short' }),
      sub: w.count ? `${plural(w.count, 'task')}, about ${aboutTime(w.minutes)}${w.top ? ` · first: ${w.top}` : ''}` : 'Nothing planned',
      tail: pill(DAY_KIND[w.kind] || w.kind, w.kind === 'free' ? 'mint' : w.kind === 'busy' ? 'amber' : '') })).join('') || empty('Your next seven days show here.'))}
    ${card('How the days are sized', `<p class="caption">Each day is a short list, not a timetable: do the tasks in any order, whenever suits you.</p>
      ${item({ icon: 'spark', title: 'Normal day: about 3 h', sub: 'A weekday with some time taken.' })}
      ${item({ icon: 'smile', title: 'Free day: up to 6 h', sub: 'A weekend or a day with nothing in your calendar.' })}
      ${item({ icon: 'clock', title: 'Busy day: at most 1 h of small tasks', sub: '6 h or more of meetings, or when you press “I’m busy today”.' })}
      <p class="caption">Never more than half your free waking time, nothing in quiet hours, at most two tasks per goal. Promises due today come first, then the goals furthest behind.</p>
      ${item({ icon: 'mail', title: 'Outlook calendar', sub: P.calendar ? 'Connected (read-only): busy times size each day.' : 'Not connected: weekdays count as normal days, weekends as free.', tail: P.calendar ? pill('Connected', 'mint') : link('#settings', 'Connect', 'link') })}`)}</div>`;
}

// ---- Home: What's new, shown once per release. Change WHATS_NEW when the lines change; Dismiss saves settings.whatsNewSeen. ----
export const WHATS_NEW = '2026-12-21';
const kbd = (cmd) => `<kbd>${esc(cmd)}</kbd>`;
const NEW_LINES = [
  ['lock', 'Tell Ollie your name and timezone', 'Your claims carry your name, and the day follows your clock.', link('#knows', 'Open What Ollie knows', 'link')],
  ['phone', 'Use Ollie on your phone', 'Settings → Phone and other devices has the address and the token. Add it to your Home Screen.', link('#settings', 'Open Settings', 'link')],
  ['clock', 'Answer the morning plan', 'Each morning Ollie asks when you’ll start task 1, then reminds you at that time.', kbd('pc when 10:00')],
  ['spark', 'Tick tasks off anywhere', 'Mark today’s tasks done from chat, the quick bar or WhatsApp.', kbd('pc did 1')],
  ['chart', 'Level, claims and boss quests', 'Done work earns XP; claim an achievement with proof. Motivation turns each part off.', link('#levels', 'Open Level', 'link')],
  ['box', 'Plugins', 'Add your own commands: drop a folder in the plugins folder and restart.', link('#plugins', 'Open Plugins', 'link')],
  ['moon', 'A 21:00 close-out and a Sunday review', 'The evening sums up the day. On Sunday, name the one thing next week must include.', kbd('pc next <text>')],
];
export function whatsNewCard(D) {
  const st = D.state?.settings;
  if (!st || st.whatsNewSeen === WHATS_NEW) return ''; // not loaded yet, or already dismissed for this release
  return card('What’s new', `<p class="caption">Start with the first three.</p><div class="daylist">${NEW_LINES.map(([icon, title, sub, tail]) => item({ icon, title, sub, tail })).join('')}</div>`,
    { pillHtml: btn('Dismiss', { act: 'whatsNew' }, 'link', 'close'), cls: 'whatsnew' });
}

// ---- Levels: Home's Level card, Level > Level (claims, bosses, trophies), Level > Motivation. D.levels comes from getLevels. ----
const STAT_NAME = { knowledge: 'Knowledge', craft: 'Craft', reach: 'Reach', wealth: 'Wealth', vitality: 'Vitality' };
const VITALITY_MAX = 14;
const VITALITY_NOTE = 'One point for each of the last 14 days. A day loses its point if you worked late at night (in quiet hours) or worked longer than your daily limit. Points come back on their own.';
const motOn = (L, key) => (L?.motivation || []).find((m) => m.key === key)?.on !== false;
const lvbar = (p, label) => `<span class="lvbar" role="img" aria-label="${esc(label)}"><i style="width:${pct(p)}%"></i></span>`;
function levelBody(L) {
  const xp = motOn(L, 'xp'), rank = motOn(L, 'rank'), streak = motOn(L, 'streak');
  const top = Math.max(20, ...Object.entries(L.stats || {}).filter(([k]) => k !== 'vitality').map(([, v]) => v));
  const w = L.week || {};
  return `${xp ? `<div class="lvhead"><b class="lvnum">Level ${esc(L.level)}</b>${lvbar((L.into / L.need) * 100, `${L.into} of ${L.need} XP`)}<small>${esc(L.need - L.into)} XP to Level ${esc(L.level + 1)} · ${esc(L.xp)} XP in all</small></div>
    <div class="lvstats">${Object.entries(STAT_NAME).map(([k, n]) => { const v = L.stats?.[k] ?? 0, vit = k === 'vitality';
      // Vitality is a 0–14 gauge, not XP: show it out of 14 and say in plain words what lowers it.
      return `<div${vit ? ` title="${VITALITY_NOTE}"` : ''}><small>${n}</small><b>${esc(vit ? `${v}/${VITALITY_MAX}` : v)}</b>${lvbar(vit ? (v / VITALITY_MAX) * 100 : (v / top) * 100, vit ? `${n} ${v} of ${VITALITY_MAX}. ${VITALITY_NOTE}` : `${n} ${v}`)}</div>`; }).join('')}</div>` : ''}
    ${rank ? `<p class="caption">Rank ${esc(L.rank?.rank)} from ${plural(L.rank?.claims ?? 0, 'claim')} with proof. ${esc(L.rank?.next || '')}.</p>` : ''}
    ${streak ? `<p class="caption">${esc(plural(w.activeDays ?? 0, 'active day'))} this week${w.repaired ? ` (${esc(w.repaired)} caught up)` : ''}${w.streak ? ` · streak: ${plural(w.streak, 'week')}` : ' · 4 make a streak week'}${w.tokens ? ` · ${plural(w.tokens, 'rest token')} saved` : ''}.${w.rested ? ' A rest token carried the streak through last week.' : ''}</p>` : ''}
    ${xp && L.vitality?.low ? '<p class="caption">Vitality is low: several late nights or over-long days in the last two weeks. Rest counts as progress too.</p>' : ''}`;
}
export function levelCard(D) {
  const L = D.levels;
  if (!L || (!motOn(L, 'xp') && !motOn(L, 'rank') && !motOn(L, 'streak'))) return '';
  // One way through to the Level page, a title-row link like the Journal card's; the buttons below are the actions.
  return card(motOn(L, 'xp') ? 'Level' : 'Progress', levelBody(L) + `<div class="actions">${link('#levels', 'Claim an achievement', 'btn', 'check')}${link('#motivation', 'How this works', 'link')}</div>`,
    { pillHtml: `<span class="actions">${motOn(L, 'rank') ? pill(`Rank ${L.rank?.rank || 'D'}`, 'mint') : ''}<a href="#levels" class="link">${motOn(L, 'bosses') ? 'Open Level and boss quests' : 'Open Level'}${ic('right')}</a></span>`, cls: 'levelcard' });
}
function bossRow(b) {
  const tail = b.state === 'defeated' ? pill('Defeated', 'mint') : b.state === 'final' ? btn('Final blow needs proof', { act: 'claimFor', id: b.id }, 'btn', 'check') : pill(`Phase ${b.phase} of 3`);
  return item({ icon: b.state === 'defeated' ? 'checked' : 'coach', title: b.title, sub: b.max ? `HP ${aboutTime(b.hp)} of ${aboutTime(b.max)} left · ${STAT_NAME[b.stat] || ''}` : 'No steps yet: the day planner adds them.', tail, cls: b.state === 'defeated' ? 'ok' : '' })
    + (b.max ? lvbar(100 - b.progress, `${b.title}: ${100 - b.progress}% HP left`) : '');
}
function levelsPage(D, ui = {}) {
  const L = D.levels;
  if (!L) return head('Level', 'chart') + notConnected('The level stream');
  const B = L.bosses || {}, goals = [...(B.featured || []), ...(B.gate || [])], kinds = Object.entries(L.kinds || {});
  const form = `<form data-form="claim"><label class="field">Achievement<select name="kind" required>${kinds.map(([k, x]) => `<option value="${esc(k)}">${esc(x.label)} (${esc(x.tier)})</option>`).join('')}</select></label>
    <label class="field">Proof<input name="proof" required maxlength="500" placeholder="https://…, CVE-2027-1234 or a file path…" autocomplete="off" spellcheck="false"></label>
    <label class="field">Title (optional)<input name="title" maxlength="160" autocomplete="off"></label>
    <label class="field">Finishes a boss (optional)<select name="goalId"><option value="">None</option>${goals.map((b) => `<option value="${esc(b.id)}"${b.id === ui.claimGoal ? ' selected' : ''}>${esc(b.title)}</option>`).join('')}</select></label>
    <p class="caption">A link, an ID or a file path counts toward Rank. A plain note counts for XP only. Claims are kept for good.</p><div class="actions"><button class="cta">${ic('check')}Claim</button></div></form>`;
  const trophies = (L.claims || []).map((c) => item({ icon: 'checked', title: c.title, sub: `${L.kinds?.[c.kind]?.label || c.kind} · ${c.tier} · ${c.proof?.value || ''}`, tail: c.verified === 'auto' ? pill('✓ Checked', 'mint') : pill(c.verified === 'self' ? 'Note' : 'Proof', c.verified === 'self' ? '' : 'mint'), cls: 'ok' })).join('');
  const bossCard = motOn(L, 'bosses') ? card('Boss quests', `<p class="caption">Each goal is a boss. Its HP is the time left in its backlog, so every step you finish is damage. The final blow needs proof.</p>
    ${(B.featured || []).map(bossRow).join('') || empty('Active goals show here as bosses.', link('#coach', 'Open goals', 'link'))}
    ${(B.gate || []).length ? `<p class="caption">Waiting at the gate (three at a time): ${esc(B.gate.map((b) => b.title).join(', '))}.</p>` : ''}
    ${(B.defeated || []).map(bossRow).join('')}`, { pillHtml: pill(`${(B.featured || []).length} active`) }) : '';
  return head('Level', 'chart', link('#motivation', 'How this works', 'btn', 'coach'))
    + `<div class="pile"><div class="split">${card('Your level', levelBody(L), { pillHtml: motOn(L, 'rank') ? pill(`Rank ${L.rank?.rank || 'D'}`, 'mint') : '' })}${card('Claim an achievement', form)}</div>
    <div class="split">${bossCard}${card('Trophies', trophies || empty('Achievements you claim stay here for good: a record you can show.'), { pillHtml: pill(String((L.claims || []).length)) })}</div></div>`;
}
function motivation(D) {
  const L = D.levels;
  if (!L) return head('How Ollie motivates you', 'coach', '', ['levels', 'Level']) + notConnected('The level stream');
  const wk = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return head('How Ollie motivates you', 'coach', link('#levels', 'Level', 'btn', 'chart'), ['levels', 'Level'])
    + `<div class="split">${card('Every technique, with a switch', `<p class="caption">Nothing is hidden: this is everything Ollie does to move you. Turn off what doesn’t help. XP, Level and Rank never go down.</p>
      ${(L.motivation || []).map((m) => item({ icon: 'spark', title: m.name, sub: m.what, tail: toggle(m.on, { motivation: m.key }, m.name) })).join('')}`)}
    ${card('Experiment log', (L.log || []).map((w) => item({ icon: 'chart', title: `Week of ${wk(w.week)}`, sub: `${plural(w.tasks, 'task')} done · ${plural(w.nudges, 'nudge')}, ${w.acted} acted on` })).join('') || empty('Each week’s counts show here.'),
      { pillHtml: pill('Counts only') })}</div>`;
}

// ---- Scout ----
function oppCard(o) {
  return `<div class="focusfind">${bigscore(o.score, '/ 100')}<div><div class="kicker">${esc(kindName(o.kind))} · ${esc(o.status)}</div><h2>${esc(o.title)}${o.company ? ` @ ${esc(o.company)}` : ''}</h2></div></div>
    <p class="caption">${esc(o.why)}</p>${o.url ? `<small>${esc(o.url)}</small>` : ''}
    ${o.contact ? item({ icon: 'mail', title: 'Contact', sub: [o.contact.name, o.contact.role, o.contact.company].filter(Boolean).join(', ') }) : ''}
    <div class="actions">${oppActions(o)}</div>`;
}
// One next step per find (apply to a job, else shortlist), "Open" as secondary, the rest under More.
function oppActions(o) {
  const tracked = ['applying', 'confirmed'].includes(o.status);
  const apply = o.kind === 'job' && !tracked && btn("I'll apply", { opp: 'applying', id: o.id }, 'cta', 'check');
  const save = !tracked && o.status !== 'saved' && btn('Shortlist', { opp: 'save', id: o.id }, apply ? 'link' : 'cta', 'checked');
  return `${apply || save || ''}${o.url ? btn('Open listing', { opp: 'open', id: o.id }, 'btn', 'publish') : ''}${o.status === 'saved' ? pill('Shortlisted', 'mint') : ''}
    ${more([apply && save, o.contact && btn('Draft outreach', { opp: 'draft', id: o.id }, 'link', 'mail'), btn('Dismiss', { opp: 'dismiss', id: o.id }, 'link', 'close')])}`;
}

function scout(D, ui) {
  if (!D.scout) return head('Scout', 'scout') + notConnected('The scout stream');
  const s = D.scout, opps = s.opportunities || [];
  const kind = ui.scoutKind || opps[0]?.kind || 'job';
  const list = opps.filter((o) => o.kind === kind).sort((a, b) => b.score - a.score);
  const sel = opps.find((o) => o.id === ui.opp) || list[0];
  const dots = radarDots(opps.slice().sort((a, b) => b.score - a.score));
  // The page's own primary action lives on the selected find; the header only starts searches.
  return head('Scout', 'scout', more([btn('Check for ideas', { act: 'scoutRun', kind: 'ideas' }, 'link', 'bulb'), link('#inbox', 'Applications', 'link', 'checked'), link('#outreach', 'Outreach drafts', 'link', 'mail')])
      + btn('Check for openings', { act: 'scoutRun', kind: 'jobs' }, 'btn', 'search'))
    + `<div class="pile"><div class="split">${card('Opportunity radar', `<div class="figure radar"><svg viewBox="0 0 480 280" class="artboard" role="img" aria-label="${opps.length} finds by score">
      ${[0.3, 0.6, 0.9].map((r) => `<ellipse class="radring" cx="240" cy="140" rx="${r * 130}" ry="${r * 130}"/>`).join('')}<path class="radaxis" d="M240 0V280M0 140H480"/>
      ${['Openings', 'Ventures', 'Products', 'IP'].map((l, i) => `<text class="radlabel" x="${[300, 300, 150, 150][i]}" y="${[30, 260, 260, 30][i]}">${l}</text>`).join('')}
      ${dots.map((d) => `<g class="raddot" data-act="pickOpp" data-id="${esc(d.id)}"><circle class="${d.score >= 70 ? 'high' : ''}" cx="${d.x}" cy="${d.y}" r="${d.id === sel?.id ? 9 : 6}"><title>${esc(d.title)} · ${d.score}</title></circle></g>`).join('')}</svg></div>
      ${choices('scoutKind', ['job', 'venture', 'product', 'ip'].map((k) => [k, `${kindName(k)} · ${opps.filter((o) => o.kind === k).length}`]), kind, 'Kind')}`,
    { pillHtml: s.running ? pill('Searching…', 'mint') : pill(plural(opps.length, 'find')) })}
    ${card('Selected find', sel ? oppCard(sel) : empty('The best match Scout finds shows here with its score and next step. Openings are checked once a day, ideas every 3 days.', btn('Check for openings', { act: 'scoutRun', kind: 'jobs' }, 'link', 'search')), { pillHtml: sel ? pill('Score out of 100') : '' })}</div>
    ${card(`${kindName(kind)} list`, list.map((o) => `<div class="item"><span class="glyph">${ic(o.status === 'saved' ? 'checked' : 'scout')}</span><div><b>${esc(o.title)}${o.company ? ` @ ${esc(o.company)}` : ''}</b><small>${esc(o.why)}</small></div>
      <div class="tail"><span class="score" aria-label="Score ${esc(o.score)} out of 100">${esc(o.score)}</span> ${btn('View', { act: 'pickOpp', id: o.id }, 'link')}</div></div>`).join('') || empty(`${kindName(kind)} finds show here, best score first.`, btn(kind === 'job' ? 'Check for openings' : 'Check for ideas', { act: 'scoutRun', kind: kind === 'job' ? 'jobs' : 'ideas' }, 'link', 'search')))}</div>`;
}

// Outbox drafts: To, address and Why up front. Approve sends only the exact text shown (the hub keeps it per draft id).
export function draftCard(d) {
  const open = d.status === 'draft';
  return `<section class="card"><div class="sectitle"><h2>To: ${esc(d.to?.name)}</h2>${pill(`#${d.n} · ${d.status}`, open ? 'amber' : d.status === 'failed' ? '' : 'mint')}</div>
    ${item({ icon: d.channel === 'linkedin' ? 'send' : 'mail', title: [d.to?.role, d.to?.company].filter(Boolean).join(', ') || d.channel, sub: d.to?.email || d.to?.linkedin ? `Address: ${d.to.email || d.to.linkedin} (${d.channel})` : `No address yet (${d.channel})` })}
    <p class="caption"><b>Why:</b> ${esc(d.why)}</p>${d.subject ? `<small>Subject: ${esc(d.subject)}</small>` : ''}
    <div class="bub">${esc(d.text)}</div>
    ${open || d.status === 'failed' ? `<div class="actions">${open ? btn('Approve and send', { ob: 'approve', id: d.id }, 'cta', 'check') : ''}
      <input data-rev="${esc(d.id)}" placeholder="How to change it" aria-label="Revise instruction">${btn('Revise', { ob: 'revise', id: d.id })}
      ${btn('Write my own', { ob: 'replace', id: d.id }, 'link')}${btn('Reject', { ob: 'reject', id: d.id }, 'link')}</div>
      <textarea data-rep="${esc(d.id)}" hidden rows="6" aria-label="Your own text"></textarea>` : ''}</section>`;
}

function outreach(D, ui) {
  if (!D.scout) return head('Outreach drafts', 'mail', '', ['scout', 'Scout']) + notConnected('The scout stream');
  const ob = D.scout.outbox || [], open = ob.filter((d) => d.status === 'draft');
  return head('Outreach drafts', 'mail', '', ['scout', 'Scout'])
    + `<p class="caption">Nothing goes out in your name until you approve the exact text. ${D.scout.settings?.mailSend ? 'Approved emails are sent.' : 'Approved emails are saved to your Outlook Drafts.'}</p>
    <div class="pile">${open.map(draftCard).join('') || card('Waiting for you', empty('Messages Ollie drafts to your contacts wait here for your OK. Start one with Draft outreach on a find that names a contact.', link('#scout', 'Open Scout', 'link', 'scout')))}
    ${card('Earlier', ob.filter((d) => d.status !== 'draft').slice(0, 15).map((d) => item({ icon: 'mail', title: `To ${d.to?.name || 'unknown recipient'}`, sub: [d.channel, d.subject].filter(Boolean).join(' · '), tail: pill(d.status, d.status === 'failed' ? 'amber' : 'mint') })).join('') || empty('Drafts you approve or reject are kept here.'))}</div>`;
}

function inbox(D) {
  const opps = (D.scout?.opportunities || []).filter((o) => ['applying', 'confirmed'].includes(o.status));
  const mail = D.state?.mail || {}, on = D.state?.settings?.mail?.enabled;
  return head('Applications', 'checked', link('#mail', 'Outlook', 'btn', 'mail'), ['scout', 'Scout'])
    + `<div class="split">${card('Tracking', opps.map((o) => item({ icon: o.status === 'confirmed' ? 'checked' : 'clock', title: `${o.title}${o.company ? ` @ ${o.company}` : ''}`, sub: o.status === 'confirmed' ? 'Receipt found in your inbox' : 'You said you would apply', tail: pill(o.status, o.status === 'confirmed' ? 'mint' : 'amber'), cls: o.status === 'confirmed' ? 'ok' : '' })).join('') || empty('Jobs you apply for are tracked here until a receipt arrives. Press “I’ll apply” on a job in Scout.', link('#scout', 'Open Scout', 'link', 'scout')))}
    ${card('Inbox check', item({ icon: 'mail', title: 'Outlook', sub: on ? (mail.signedIn ? 'Watching for application receipts' : 'Signed out') : 'Inbox watching is off', tail: pill(on && mail.signedIn ? 'On' : 'Off', on && mail.signedIn ? 'mint' : '') }) + `<p class="caption">Ollie never submits applications. It tracks the ones you start and confirms them from receipts.</p>`)}</div>`;
}

// ---- Ideas: scorecard, capacity budget ----
// A labelled bar; v is a 0-100 fill or null for text only, tail is HTML the caller already escaped.
const bar = (label, v, tail) => `<div class="scorebar"><small>${esc(label)}</small>${v == null ? '<span></span>' : `<span class="meter"><b style="width:${pct(v)}%"></b></span>`}<span>${tail}</span></div>`;
const VERDICT_CLS = { add: 'mint', replace: 'amber', merge: 'amber' };
function ideaCard(w) {
  const s = w.scorecard, prune = w.source === 'prune', judged = !!s || prune;
  const title = prune && !/^Retire /.test(w.title || '') ? `Retire ${w.title}` : w.title;
  const reason = s?.reason || (prune ? 'unused for 30 days' : w.why);
  const c = s?.cost || {}, o = s?.overlap || {};
  const sc = s ? bar('Value', ((s.value ?? 0) / 5) * 100, esc(`${s.value ?? '–'}/5${s.does ? ` · ${s.does}` : ''}`))
    + bar('Overlap', o.feature ? 100 : 0, esc(o.feature ? `${o.feature}${o.extendInstead ? ' · extend it instead' : ''}` : 'none'))
    + bar('Cost', ((c.upkeep ?? 0) / 5) * 100, esc(`upkeep ${c.upkeep ?? '–'}/5 · +${c.loops ?? 0} loops, +${c.sections ?? 0} sections, ~${c.ramMb ?? 0} MB`))
    + bar('Risk', Math.min(5, (s.risk || []).length) * 20, (s.risk || []).map((r) => pill(r, 'amber')).join(' ') || 'none')
    + bar('Evidence', null, esc(s.evidence || '–')) : '';
  // A one-line summary; the scorecard and decisions open on demand (one at a time).
  const verdict = s ? pill(s.verdict, VERDICT_CLS[s.verdict] || '') : pill(prune ? 'retire' : w.status === 'parked' ? 'parked' : 'being judged');
  return `<details name="proposal"><summary>${item({ icon: prune ? 'clock' : 'bulb', title: `${w.n ? `${w.n}. ` : ''}${title}`, sub: reason || '', tail: verdict })}</summary><div class="more">
    ${judged ? '' : `<p class="caption">Being judged…</p>`}${sc}
    ${s?.goals?.length ? `<small>Serves: ${esc(s.goals.join(', '))}</small>` : ''}${s?.needsCoreCard ? item({ icon: 'shield', title: 'Needs a core approval', cls: 'warn' }) : ''}
    <div class="actions">${judged ? btn(prune ? 'Approve retiring' : 'Approve and build', { act: 'idea', id: w.id, op: 'ok' }, 'btn', 'check') : ''}${btn('Park', { act: 'idea', id: w.id, op: 'park' }, 'link')}${btn('Reject', { act: 'idea', id: w.id, op: 'no' }, 'link')}</div></div></details>`;
}
function capacityCard(c = {}) {
  const caps = c.caps || {}, used = c.used || {};
  const rows = [['Hub sections', used.hubSections, caps.hubSections], ['Background loops', used.backgroundLoops, caps.backgroundLoops]];
  const full = rows.some(([, u, m]) => m && u >= m);
  // Inside the proposals card, collapsed: the summary line already says whether there is room.
  return `<details><summary>Capacity budget${full ? ` ${pill('Full', 'amber')}` : ` ${pill('Room for one more', 'mint')}`}</summary><div class="more">`
    + rows.map(([l, u, m]) => (m ? bar(l, ((u ?? 0) / m) * 100, esc(`${u ?? 0} / ${m}`)) : '')).join('')
    + (caps.idleRamMb ? bar('Idle RAM cap', null, esc(`${caps.idleRamMb} MB`)) : '')
    + `<p class="caption">${full ? 'Full: a new feature must replace or merge with one of these.' : 'There is room for a new feature.'}</p>
    <div class="chips">${(c.features || []).map((f) => pill(f.label)).join('')}</div></div></details>`;
}
function ideasBlock(D) {
  if (!D.ideas) return '';
  const P = D.ideas.proposals || [];
  return `<div class="split">${card('Your idea', `<form data-form="idea"><label class="field">Idea<textarea name="text" rows="3" maxlength="500" required placeholder="A feature or change Ollie should have…"></textarea></label>
      <div class="actions"><button class="cta">${ic('bulb')}Judge my idea</button></div>
      <p class="caption">Ollie scores it on value, overlap, cost, risk and your usage, then proposes to add, replace, merge, park or reject it. Nothing is built until you approve.</p></form>`)}
    ${card('Ideas to judge', (P.map(ideaCard).join('') || empty('Ideas you submit, and features Ollie suggests retiring, show here with a scorecard.')) + capacityCard(D.ideas.capacity),
    { pillHtml: P.length ? pill(plural(P.length, 'proposal')) : '' })}</div>`;
}
function usageCard(I) {
  const label = new Map((I.capacity?.features || []).flatMap((f) => (f.usageKeys || []).map((k) => [k, f.label])));
  const top = (I.usage || []).slice().sort((a, b) => b.count - a.count).slice(0, 8);
  const unused = [...new Set((I.unused || []).map((k) => label.get(k) || k))];
  return card('Feature usage · 30 days', (top.map((u) => item({ icon: 'chart', title: u.key, sub: `last ${when(u.lastAt)}`, tail: esc(u.count) })).join('') || empty('Nothing counted yet.'))
    + `<div class="sectitle"><h2>Unused for 30 days</h2>${pill(String(unused.length), unused.length ? 'amber' : 'mint')}</div>${unused.map((l) => item({ icon: 'clock', title: l })).join('') || empty('Everything was used.')}
    <p class="caption">Counted on this PC only: page visits, buttons and commands; never what you type.</p>`);
}

// ---- Upgrades ----
const WISH_STEP = { idea: 0, queued: 1, building: 1, testing: 2, ready: 3, installed: 4 };
function upgrades(D, ui) {
  if (!D.upgrade) return head('Upgrades', 'upgrades') + ideasBlock(D) + notConnected('The upgrade stream');
  const U = D.upgrade, wishes = U.wishes || [], latest = wishes.find((w) => w.status !== 'rejected');
  const step = WISH_STEP[latest?.status] ?? -1;
  const wbtn = (w) => `${['idea', 'queued', 'failed', 'rejected'].includes(w.status) ? btn('Build now', { act: 'wish', id: w.id, op: 'build' }) : ''}${['idea', 'failed', 'rejected'].includes(w.status) ? btn('Queue', { act: 'wish', id: w.id, op: 'queue' }, 'link') : ''}${['idea', 'queued', 'ready'].includes(w.status) ? btn('Reject', { act: 'wish', id: w.id, op: 'reject' }, 'link') : ''}`;
  const wishRow = (w) => `<details name="wish"><summary>${item({ icon: 'bulb', title: `${w.n}. ${w.title}`, sub: [w.source, w.priority != null && `priority ${w.priority}`].filter(Boolean).join(' · '), tail: pill(w.status, w.status === 'idea' ? 'amber' : ['ready', 'installed'].includes(w.status) ? 'mint' : '') })}</summary>
      <div class="more">${w.why ? `<p class="caption">${esc(w.why)}</p>` : ''}${w.detail ? `<p class="caption">${esc(w.detail)}</p>` : ''}<div class="actions">${wbtn(w)}</div></div></details>`;
  const shown = wishes.slice(0, 6), rest = wishes.slice(6, 20), ideasN = wishes.filter((w) => w.status === 'idea').length;
  return head('Upgrades', 'upgrades', more([link('#approvals', 'Review ideas', 'link', 'bell'), link('#lab', 'Sandbox', 'link', 'code'), link('#recovery', 'Recovery', 'link', 'refresh')]))
    + `<div class="split">${card('Upgrade path', `<div class="journey">${['Idea', 'Build', 'Test', 'Approve', 'Install'].map((l, i) => `<div class="${i < step ? 'past' : i === step ? 'here' : ''}"><span>${ic(['bulb', 'code', 'checked', 'shield', 'install'][i])}</span><b>${l}</b></div>`).join('')}</div>
      <p class="caption">${latest ? `Latest: ${esc(latest.title)} (${esc(latest.status)})` : 'Add a wish to start an upgrade.'}</p>
      <details><summary>Protection ${pill(U.settings?.enabled ? 'Self-upgrade on' : 'Self-upgrade off', U.settings?.enabled ? 'mint' : '')}</summary><div class="more">
      ${item({ icon: 'shield', title: 'Safety core', sub: 'Changes to protected files need your approval.', tail: pill('Locked', 'mint') })
      + item({ icon: 'refresh', title: 'Crash recovery', sub: (U.crashes || []).length ? `${plural(U.crashes.length, 'crash signature')} logged` : 'No crashes logged', tail: link('#recovery', 'Inspect', 'link') })
      + item({ icon: 'lock', title: 'Self-upgrade', sub: U.settings?.enabled ? `Research every ${U.settings.researchEveryDays ?? 7} days` : 'Off', tail: pill(U.settings?.enabled ? 'On' : 'Off', U.settings?.enabled ? 'mint' : '') })}</div></details>`)}
    ${card('Wishlist', `<form data-form="wish" class="actions"><input name="t" placeholder="A feature Ollie should build…" maxlength="120" aria-label="New wish"><button class="btn">Add and build</button></form>
      ${shown.map(wishRow).join('') || empty('Features you or Ollie want built show here. Type one above to add it.')}
      ${rest.length ? `<details><summary>Show ${plural(rest.length, 'more wish', 'more wishes')}</summary><div class="more">${rest.map(wishRow).join('')}</div></details>` : ''}`,
    { pillHtml: ideasN ? pill(plural(ideasN, 'idea'), 'amber') : '' })}</div>${ideasBlock(D)}`;
}

function lab(D) {
  const U = D.upgrade || {}, title = (id) => (U.wishes || []).find((w) => w.id === id)?.title ?? '';
  return head('Sandbox', 'code', link('#approvals', 'Review ideas', 'btn', 'bell'), ['upgrades', 'Upgrades'])
    + ((U.upgrades || []).map((u) => {
      const total = (u.tests?.pass ?? 0) + (u.tests?.fail ?? 0);
      return `<div class="split">${card(title(u.wishId) || u.branch || 'Upgrade', `<div class="figure tinyart">${bigscore(total ? pct(((u.tests?.pass ?? 0) / total) * 100) : '–', '% passed')}</div>`, { pillHtml: pill(u.status, u.status === 'awaiting_install' ? 'amber' : u.status === 'installed' ? 'mint' : '') })}
      ${card('Checks', item({ icon: 'checked', title: 'Tests', sub: u.tests ? `${u.tests.pass ?? 0} passed, ${u.tests.fail ?? 0} failed` : 'Not run yet', cls: u.tests?.fail ? 'warn' : 'ok' })
        + item({ icon: 'shield', title: 'Protected core', sub: u.coreChanged?.length ? `Changed: ${u.coreChanged.join(', ')}` : 'Unchanged', cls: u.coreChanged?.length ? 'warn' : 'ok' })
        + item({ icon: 'file', title: 'Files', sub: (u.files || []).join(', ') || 'No files changed' })
        + item({ icon: 'clock', title: 'Built', sub: `${when(u.at)}${u.commit ? ` · ${String(u.commit).slice(0, 7)}` : ''}` })
        + `<div class="actions">${u.status === 'awaiting_install' ? btn('Install…', { act: 'upgrade', id: u.id, op: 'install' }, 'cta', 'install') : ''}</div>`)}</div>`;
    }).join('') || card('Sandbox runs', empty('Each upgrade Ollie builds is tested here before you decide to install it. Press Build now on a wish.', link('#upgrades', 'Open wishlist', 'link', 'bulb'))));
}

function recovery(D) {
  const U = D.upgrade || {}, inst = D.hub?.installers || [];
  return head('Recovery', 'refresh', link('#upgrades', 'Upgrades'), ['upgrades', 'Upgrades'])
    + `<div class="split">${card('Installed upgrades', (U.upgrades || []).filter((u) => ['installed', 'rolled_back'].includes(u.status)).map((u) => item({ icon: 'install', title: u.branch || u.commit || 'upgrade', sub: when(u.at), tail: u.status === 'installed' && u.prevInstaller ? btn('Roll back…', { act: 'upgrade', id: u.id, op: 'rollback' }) : pill(u.status) })).join('') || empty('Upgrades Ollie installs are listed here so you can roll one back.', link('#lab', 'Open sandbox', 'link', 'code')))}
    ${card('Recent crashes', (U.crashes || []).map((c) => item({ icon: 'alert', title: c.signature, sub: `last ${when(c.lastAt)}`, tail: `×${esc(c.count)}`, cls: 'warn' })).join('') || empty('Crashes are logged here with how often they happened. None so far.'))}</div>
    ${card('Kept installers', inst.map((f) => item({ icon: 'file', title: f.name, sub: when(f.at) })).join('') || empty('The installer from before each upgrade is kept here for roll back.'), { pillHtml: pill('data\\installers') })}
    ${card('Watchdog', `<p class="caption">If Ollie crashes, the watchdog restores it from the known-good copy and restarts it within about 25 s. Three failed boots after an upgrade roll it back.</p>`)}`;
}

// ---- Fleet ----
export function fleet(D, ui = {}) {
  if (!D.fleet) return head('Fleet', 'fleet') + notConnected('The fleet stream');
  const f = D.fleet;
  return head('Fleet', 'fleet', btn(f.enabled ? 'Turn hub off' : 'Turn hub on', { fleet: f.enabled ? 'disable' : 'enable' }, 'btn', 'pc') + link('#distribution', 'Signed updates', 'cta', 'shield'))
    + `${ui.fleetError ? `<p class="caption">${esc(ui.fleetError)}</p>` : ''}<div class="split">${card('Your network', `<div class="journey">${['Build', 'Sign here', 'Distribute', 'Verify'].map((l, i) => `<div class="${f.enabled ? (i < 2 ? 'past' : i === 2 ? 'here' : '') : ''}"><span>${ic(['code', 'lock', 'publish', 'shield'][i])}</span><b>${l}</b></div>`).join('')}</div>
      ${item({ icon: 'pc', title: 'This PC', sub: f.enabled ? `Hub at ${(f.url || []).join(' · ') || 'starting…'}` : 'Hub is off', tail: pill(f.enabled ? 'Hub' : 'Off', f.enabled ? 'mint' : '') })}`,
    { pillHtml: pill(plural((f.devices || []).length, 'device')) })}
    ${card('Devices', (f.devices || []).map((d) => item({ icon: d.platform === 'darwin' ? 'pc' : 'pc', title: d.name, sub: `${d.platform} · ${d.version} · ${when(d.lastSeen)} ${d.detail || ''}`, tail: pill(d.status, d.status === 'ok' ? 'mint' : 'amber') })).join('') || empty('Other PCs that follow this hub show here with their version.', f.enabled ? '' : btn('Turn hub on', { fleet: 'enable' }, 'link', 'pc')))}</div>`;
}

function distribution(D, ui = {}) {
  const f = D.fleet;
  if (!f) return head('Signed updates', 'shield', '', ['fleet', 'Fleet']) + notConnected('The fleet stream');
  return head('Signed updates', 'shield', f.enabled ? btn('Publish current code', { fleet: 'publish' }, 'cta', 'publish') + btn('New token', { fleet: 'rotateToken' }) : '', ['fleet', 'Fleet'])
    + `<div class="split">${card('Release', item({ icon: 'publish', title: `Release ${f.version || 'none yet'}`, sub: 'Followers install only builds signed by this PC.' })
      + item({ icon: 'lock', title: 'Key fingerprint', sub: f.fingerprint || 'No key yet' })
      + item({ icon: 'phone', title: 'Token', sub: ui.token ? `${ui.token} (shown once: copy it to the follower now)` : f.token || 'No token yet' })
      + (f.publicKey ? `<details><summary>Hub public key (save as hub.pem on the follower)</summary><div class="more"><pre class="caption">${esc(f.publicKey)}</pre></div></details>` : ''))}
    ${card('Portability warnings', (f.portability || []).map((w) => item({ icon: 'alert', title: `${w.file}:${w.line}`, sub: w.why, cls: 'warn' })).join('') || empty('Code that would break on another PC is flagged here. None found.'), { pillHtml: (f.portability || []).length ? pill(String(f.portability.length), 'amber') : '' })}</div>`;
}

// ---- Needs you ----
function approvals(D) {
  const cards = pendingCards(D), ALWAYS = ['install', 'send', 'publish', 'payment', 'credentials'];
  const tasks = D.state?.tasks || [], n = needsYou(D);
  const drafts = (D.scout?.outbox || []).filter((d) => d.status === 'draft');
  const ideas = (D.upgrade?.wishes || []).filter((w) => w.status === 'idea');
  const installs = (D.upgrade?.upgrades || []).filter((u) => u.status === 'awaiting_install');
  const overdue = n.filter((x) => x.kind === 'overdue');
  return head('Needs you', 'bell', link('#activity', 'Activity', 'btn', 'live') + link('#settings', 'Permissions', 'btn', 'settings'))
    + `<div class="split"><div class="pile">${card('Waiting for your OK', cards.map((c) => `<div class="item warn"><span class="glyph">${ic('alert')}</span><div><b>#${esc(c.n)} ${esc(tasks.find((t) => t.id === c.taskId)?.title || c.tool)}</b><small>${esc(c.summary)}</small></div><div class="tail">${pill(c.category, 'amber')}</div></div>
      <div class="actions">${btn('Allow', { card: 'allow', id: c.id }, 'cta', 'check')}${btn('Deny', { card: 'deny', id: c.id }, 'btn', 'close')}${ALWAYS.includes(c.category) ? btn(`Always for ${c.category}`, { card: 'always', id: c.id }) : ''}</div>`).join('') || empty('Risky steps an agent wants to take, like installs or sending messages, wait here for your OK. Nothing is waiting.', link('#activity', 'See activity', 'link', 'live')),
    { pillHtml: pill(String(cards.length), cards.length ? 'amber' : 'mint') })}
    ${card('Outreach drafts', drafts.map((d) => item({ icon: 'mail', title: `To ${d.to?.name}`, sub: [d.to?.email || d.to?.linkedin, d.why].filter(Boolean).join(' · '), tail: link('#outreach', 'Review', 'link'), cls: 'warn' })).join('') || empty('Outreach messages wait here before anything is sent in your name.', link('#scout', 'Open Scout', 'link', 'scout')))}
    ${overdue.length ? card('Overdue promises', overdue.map((x) => item({ icon: 'clock', title: x.title, sub: x.sub, tail: btn('Done', { act: 'commit', id: x.id, status: 'done' }), cls: 'warn' })).join('')) : ''}</div>
    <div class="pile">${card('Upgrade reviews', `<div class="reviewsummary"><div><b>${installs.length ? `${plural(installs.length, 'install')} to approve` : 'Nothing to approve'}${ideas.length ? ` · ${plural(ideas.length, 'idea')} to look at` : ''}</b><small>Ideas wait until you test or decline them; installs need this OK.</small></div></div>
      ${installs.map((u) => item({ icon: 'install', title: `Install ${u.branch || 'upgrade'}`, sub: `${u.tests ? `tests ${u.tests.pass ?? 0} passed, ${u.tests.fail ?? 0} failed` : 'tests not run'}${u.coreChanged?.length ? ' · changes the protected core' : ''}`, tail: btn('Install…', { act: 'upgrade', id: u.id, op: 'install' }), cls: 'warn' })).join('')}
      ${ideas.map((w) => `<details name="ideas"><summary><span class="rec"><span>${esc(w.title)}</span><small class="choice">${esc(w.source)}</small></span></summary><div class="more">${w.why ? `<p class="caption">${esc(w.why)}</p>` : ''}
      <div class="actions">${btn('Test in sandbox', { act: 'wish', id: w.id, op: 'build' })}${btn('Decline', { act: 'wish', id: w.id, op: 'reject' })}</div></div></details>`).join('')}`, { cls: 'decisiondock' })}
    ${card('Decision rules', `<div class="journey"><div class="past"><span>${ic('eye')}</span><b>Inspect</b></div><div class="here"><span>${ic('check')}</span><b>Decide</b></div><div><span>${ic('file')}</span><b>Record</b></div></div>
      <p class="caption">While you are away, risky steps (installs, messages, publishing, payments, credentials) wait here and go to WhatsApp. A sandbox test never grants permission to install.</p>`)}</div></div>`;
}

// ---- Tools ----
function tools(D) {
  const st = D.state?.settings || {}, mail = D.state?.mail || {}, wa = D.hub?.whatsapp;
  const tile = (href, icon, title, sub, on) => `<a class="linktile" href="#${href}"><span class="tileicon">${ic(icon)}</span><div><b>${esc(title)}</b><small>${esc(sub)}</small></div>${on == null ? '' : pill(on ? 'On' : 'Off', on ? 'mint' : '')}</a>`;
  return head('Tools', 'tools', link('#settings', 'Settings', 'btn', 'settings') + link('#quick', 'Quick bar', 'cta', 'cmd'))
    + `<div class="split narrow">${card('Senses', `<div class="figure tinyart">${ic('eye', 'bigeye')}</div>${item({ icon: 'eye', title: 'Screen glances', sub: 'Every 2 minutes · described on this PC only', tail: pill(st.tools?.screen ? 'On' : 'Off', st.tools?.screen ? 'mint' : '') })}
      <div class="actions">${link('#senses', 'Awareness', 'link', 'eye')}${link('#settings', 'Access', 'link', 'lock')}</div>`)}
    ${card('Hands', `<div class="links">${tile('mail', 'mail', 'Outlook', mail.signedIn ? 'Signed in · triage and drafts' : 'Signed out', !!(st.mail?.enabled && mail.signedIn))}
      ${tile('whatsapp', 'phone', 'WhatsApp', wa ? (wa.connected ? 'Connected' : wa.present ? 'Not connected' : 'Not linked') : 'Status unknown', !!wa?.connected)}
      ${tile('quick', 'cmd', 'Quick bar', `${D.hub?.hotkey || st.hotkey || 'Control+Space'} · apps, files, alarms`, null)}
      ${tile('plugins', 'box', 'Plugins', plural((D.plugins || []).length, 'plugin'), null)}
      ${tile('inbox', 'checked', 'Applications', 'Inbox verification', null)}
      ${tile('github', 'code', 'GitHub', D.github?.status?.loggedIn ? `${D.github.status.account} · projects` : 'Not logged in', D.github ? !!D.github.status?.loggedIn : null)}</div>`)}</div>
    ${card('Shortcuts', `<div class="actions">${link('#chat', 'Chat', 'link', 'chat')}${link('#activity', 'Activity', 'link', 'live')}${link('#system', 'System', 'link', 'pc')}${link('#approvals', 'Needs you', 'link', 'bell')}${link('#guide', 'Guide', 'link', 'file')}</div>`)}`;
}

function senses(D) {
  const st = D.state?.settings || {}, g = D.hub?.glances || [];
  return head('Awareness', 'eye', link('#settings', 'Access', 'btn', 'lock'), ['tools', 'Tools'])
    + `<div class="split">${card('Screen glances', `${item({ icon: 'eye', title: 'See screen', sub: 'A local model describes the screen every 2 minutes. Paused while you are away or a GPU job runs.', tail: toggle(st.tools?.screen, { tool: 'screen' }, 'See screen') })}
      ${g.slice().reverse().map((l) => `<div class="bub">${esc(l)}</div>`).join('') || empty(st.tools?.screen ? 'Short descriptions of your screen show here every 2 minutes.' : 'Short descriptions of your screen show here once See screen is on.')}`, { pillHtml: g.length ? pill(`${g.length} recent`) : '' })}
    ${card('Apps that block glances', `<label class="field">One per line: when the active window title contains one, no glance is taken.<textarea data-input="blockApps" rows="8">${esc((st.blockApps || []).join('\n'))}</textarea></label>
      <div class="actions">${btn('Save list', { act: 'saveBlockApps' }, 'cta')}</div>`)}</div>`;
}

function mailPage(D) {
  const m = D.state?.mail || {}, on = !!D.state?.settings?.mail?.enabled;
  return head('Outlook', 'mail', link('#inbox', 'Applications', 'btn', 'checked'), ['tools', 'Tools'])
    + `<div class="split">${card('Mail', `${item({ icon: 'mail', title: 'Watch my inbox', sub: 'Ollie triages new mail every 5 minutes and drafts replies. You send.', tail: toggle(on, { mail: 'toggle' }, 'Watch my inbox') })}
      ${m.login ? `<p class="caption">Enter code <b>${esc(m.login.userCode)}</b> (copied) at ${esc(m.login.verificationUri)} in the browser that just opened.</p>`
        : m.signedIn ? `${item({ icon: 'checked', title: 'Signed in', sub: 'Mail.ReadWrite, no Mail.Send', cls: 'ok' })}<div class="actions">${btn('Sign out', { mail: 'out' })}</div>`
        : `<div class="actions">${btn('Sign in', { mail: 'in' }, 'cta')}</div>`}
      ${m.error ? `<p class="caption">${esc(m.error)}</p>` : ''}`, { pillHtml: pill(m.signedIn ? 'Signed in' : 'Signed out', m.signedIn ? 'mint' : '') })}
    ${card('Commands', ['mail: the latest triage, numbered', 'draft <n> <how>: a reply draft for mail n', 'Outreach messages from Scout are saved to Drafts after you approve them.'].map((t) => item({ icon: 'cmd', title: t })).join(''))}</div>`;
}

function whatsapp(D) {
  const wa = D.hub?.whatsapp, st = D.state?.settings || {};
  const status = !wa ? 'Unknown' : wa.connected ? 'Connected' : wa.present ? 'Not connected right now' : 'Not linked (data\\wa-auth missing)';
  return head('WhatsApp', 'phone', link('#settings', 'Permissions', 'btn', 'lock'), ['tools', 'Tools'])
    + `<div class="split">${card('Linked device', `${item({ icon: 'phone', title: 'Your phone', sub: status, tail: pill(wa?.connected ? 'Linked' : 'Offline', wa?.connected ? 'mint' : 'amber') })}
      <p class="caption">While you are away, approvals and reminders go here. At the PC they show on the desktop.</p>`)}
    ${card('Commands', [['pc status', 'What is running'], ['pc allow <n> / pc deny <n>', 'Answer a waiting step'], ['pc promises', 'Open promises'], ['pc mail', 'Latest mail triage'], ['ollie stand down', 'Pause nudges and blocking for 2 h']].map(([c, d]) => item({ icon: 'cmd', title: c, sub: d })).join(''))}</div>`;
}

function quick(D, ui) {
  const alarms = D.hub?.alarms || [];
  return head('Quick bar', 'cmd', '', ['tools', 'Tools'])
    + `<div class="split">${card('Search', `<form data-form="search"><label class="field">Apps, files, folders, sums like 12*7, or "alarm 5pm tea"<input name="q" value="${esc(ui.q || '')}" autocomplete="off"></label></form>
      ${(ui.results || []).map((r, i) => `<div class="item"><span class="glyph">${ic({ app: 'pc', file: 'file', folder: 'folder', calc: 'calc', alarm: 'clock', mission: 'spark' }[r.kind] || 'search')}</span><div><b>${esc(r.title)}</b><small>${esc(r.subtitle || r.kind)}</small></div><div class="tail">${btn('Run', { act: 'runResult', i })}</div></div>`).join('')}
      <p class="caption">Press ${esc(D.hub?.hotkey || 'Control+Space')} anywhere for the floating bar. Anything that is not an app, file, sum or alarm becomes a mission.</p>`)}
    ${card('Alarms', alarms.map((a) => item({ icon: 'clock', title: a.label, sub: when(Date.parse(a.at)) })).join('') || empty('Alarms you set from the quick bar show here. Try "alarm 5pm tea" in the search box.'), { pillHtml: alarms.length ? pill(String(alarms.length)) : '' })}</div>`;
}

// GitHub: repo URLs come from gh (already checked to be https://github.com/), names and descriptions are untrusted text.
function github(D) {
  const g = D.github;
  if (!g) return head('GitHub', 'code', '', ['tools', 'Tools']) + `<div class="split">${card('GitHub', notConnected('GitHub'))}</div>`;
  const st = g.status || {};
  return head('GitHub', 'code', btn('Refresh', { act: 'githubRefresh' }, 'btn', 'refresh'), ['tools', 'Tools'])
    + `<div class="split">${card('Account', st.loggedIn ? item({ icon: 'checked', title: `Signed in as ${st.account}`, sub: 'Through the gh CLI. Ollie never holds the token.', cls: 'ok' })
        : `${item({ icon: 'alert', title: st.error || 'Not logged in', sub: 'Run `gh auth login` in a terminal, then Refresh.', cls: 'warn' })}`, { pillHtml: pill(st.loggedIn ? 'Connected' : 'Offline', st.loggedIn ? 'mint' : 'amber') })}
    ${card('New project', `<form data-form="project"><label class="field">Name<input name="name" required pattern="[a-z0-9][a-z0-9\\-]{1,40}" maxlength="41" placeholder="my-app" autocomplete="off"></label>
      <label class="field">What to build<textarea name="brief" rows="4" required maxlength="4000"></textarea></label>
      <label class="field">Stack (optional)<input name="stack" maxlength="200" placeholder="e.g. Python + FastAPI"></label>
      <p class="caption">Ollie makes &lt;projects folder&gt;\\&lt;name&gt;, runs git init and starts a build mission. Agents never publish: when it's built, press Create private repo on the project.</p>
      <div class="actions"><button class="cta">Start project</button></div></form>`)}</div>
    <div class="split">${card('Your projects', (g.projects || []).map((p) => item({ icon: 'folder', title: p.name, sub: `${p.path} · ${when(p.createdAt)}`,
        tail: `${btn('Open folder', { act: 'open', path: p.path }, 'link')}${p.repoUrl ? btn('Open on GitHub', { act: 'openUrl', url: p.repoUrl }, 'link') : btn('Create private repo', { act: 'publishProject', id: p.id }, 'link')}` })).join('') || empty('Projects you start here get a folder, git and a build mission. Use New project to start one.'), { pillHtml: (g.projects || []).length ? pill(String(g.projects.length)) : '' })}
    ${card('Repos', `${g.error ? `<p class="caption">${esc(g.error)}</p>` : ''}${(g.repos || []).map((r) => item({ icon: 'code', title: r.name, sub: `${r.isPrivate ? 'private' : 'public'} · ${when(Date.parse(r.updatedAt))}${r.description ? ` · ${r.description}` : ''}`,
        tail: btn('Open on GitHub', { act: 'openUrl', url: r.url }, 'link') })).join('') || empty(st.loggedIn ? 'Your GitHub repos show here, newest first.' : 'Your GitHub repos show here once gh is logged in.', btn('Refresh', { act: 'githubRefresh' }, 'link', 'refresh'))}`, { pillHtml: (g.repos || []).length ? pill(String(g.repos.length)) : '' })}</div>`;
}

// ---- System ----
function system(D, ui) {
  const s = D.state?.sys || {}, u = D.state?.usage || {}, split = costSplit(D);
  const samples = ui.samples || [];
  const ram = s.ram ? pct((s.ram.used / s.ram.total) * 100) : null;
  return head('System', 'pc', link('#activity', 'Activity', 'btn', 'live') + link('#settings', 'Settings', 'btn', 'settings'))
    + `<div class="split wide">${card('Resources', `<div class="resources"><div>${bigscore(s.cpu ?? '–', '%')}<b>CPU</b><small>Processor</small></div>
      <div>${bigscore(s.gpu ? pct(s.gpu.util) : '–', '%')}<b>GPU</b><small>${s.gpu ? `${(s.gpu.memUsed / 1024).toFixed(1)} / ${Math.round(s.gpu.memTotal / 1024)} GB${s.ownMb ? ` · Ollie ${(s.ownMb / 1024).toFixed(1)} GB` : ''}` : 'not read'}</small></div>
      <div>${bigscore(ram ?? '–', '%')}<b>RAM</b><small>${s.ram ? `${s.ram.used} / ${s.ram.total} GB` : 'not read'}</small></div></div>
      <div class="sectitle"><h2>Since this window opened</h2>${samples.length ? pill(plural(samples.length, 'sample')) : ''}</div>
      <div class="figure graph"><svg viewBox="0 0 540 160" class="artboard" role="img" aria-label="CPU, GPU and RAM trend"><path class="series cpu" d="${linePath(samples, 'cpu')}"/><path class="series gpu" d="${linePath(samples, 'gpu')}"/><path class="series ram" d="${linePath(samples, 'ram')}"/></svg></div>
      <ul class="legend" aria-label="Chart key">${[['cpu', 'CPU'], ['gpu', 'GPU'], ['ram', 'RAM']].map(([k, l]) => `<li><svg class="swatch" viewBox="0 0 24 8" aria-hidden="true"><path class="series ${k}" d="M0 4H24"/></svg>${l}</li>`).join('')}</ul>`)}
    ${card('Usage and cost', `<div class="costhero"><small>Claude today, USD</small><b>$${(u.costUsd ?? 0).toFixed(2)}</b>${u.tasks ? `<small>${[plural(u.tasks, 'task'), u.tokens && tokensText(u.tokens)].filter(Boolean).join(' · ')}</small>` : '<small>No tasks yet today</small>'}</div>
      <div class="sectitle"><h2>By source</h2></div>${split.map((x) => item({ icon: 'chart', title: x.source, sub: [plural(x.tasks, 'task'), x.tokens && tokensText(x.tokens)].filter(Boolean).join(' · '), tail: `$${x.costUsd.toFixed(2)}` })).join('') || empty('Cost per source (chat, missions, Scout…) shows here once a task finishes today.')}
      ${item({ icon: 'shield', title: 'Safety hook', sub: D.hub?.hookOk === false ? 'Self-test failed: agents are off' : 'Self-test passed', cls: D.hub?.hookOk === false ? 'warn' : 'ok' })}
      ${D.hub?.version ? item({ icon: 'code', title: 'Ollie version', sub: D.hub.version }) : ''}`)}</div>${D.ideas ? usageCard(D.ideas) : ''}${D.models ? modelsCard(D.models) : ''}`;
}

// Which model runs what (core/models.mjs) and the latest picks, Claude and local.
export function modelsCard(m) {
  const tiers = Object.values(m.tiers || {}).map((t) => item({ icon: 'spark', title: t.label, sub: t.use, tail: pill(String(m.counts?.[t.label] || 0)) })).join('');
  const local = Object.entries(m.local || {}).map(([k, v]) => item({ icon: 'pc', title: `Local ${v}`, sub: k === 'chat' ? 'chat replies, sorting messages, mind thinking' : 'screen glances', tail: pill(String(m.counts?.[`Local ${v}`] || 0)) })).join('');
  const recent = (m.recent || []).slice(0, 12).map((e) => item({ icon: e.where === 'local' ? 'pc' : 'spark', title: e.what ? `${e.label}: ${e.what}` : e.label, sub: e.why, tail: esc(hhmm(e.at)) })).join('') || empty('No model used since Ollie started.');
  return `<div class="split">${card('Models', `${tiers}${local}<p class="caption">Each task gets the model that fits it. Counts are since Ollie started; every pick is also in ollie.log.</p>`)}${card('Latest picks', recent, { pillHtml: pill(String((m.recent || []).length)) })}</div>`;
}

// ---- Settings ----
// Only "See screen" is enforced today; per-tool agent switches were removed until the guard checks them.
const TOOLS = { screen: 'See screen' };
const STREAM_NOTE = { mind: 'Thinks on a schedule and keeps a private journal.', coach: 'Holds you to promises with reminders.', scout: 'Looks for opportunities and ideas (opt-in).', upgrade: 'Researches and builds its own upgrades.', fleet: 'Turn on from the Fleet page.' };
// Read-only Outlook calendar for the day planner: its own device-code sign-in (Calendars.Read only).
function calendarRow(D) {
  const c = D.day?.calendarState || {};
  const tail = c.login ? '' : c.signedIn ? btn('Disconnect', { act: 'calendar', op: 'out' }, 'link') : btn('Connect Outlook calendar', { act: 'calendar', op: 'in' }, 'btn', 'mail');
  return item({ icon: 'mail', title: 'Outlook calendar', sub: c.login ? `Enter code ${c.login.userCode} (copied) at ${c.login.verificationUri} in the browser that just opened.`
    : c.signedIn ? 'Connected, read-only. Busy times size each day’s tasks.' : 'Lets the day planner see how busy each day is. Read-only: Ollie never changes or reads the content of your events.', tail })
    + (c.error ? `<p class="caption">${esc(c.error)}</p>` : '');
}
// The phone / other-computer web app on the remote API. The token is copied to the clipboard by main, never put in this markup.
function remoteRow(D) {
  const r = D.remote;
  if (!r) return '';
  const sub = r.public ? `Open ${r.url} on the phone or another computer through your VPN, at home or away, paste the token once, then Add to Home Screen.`
    : !r.lan ? 'Only this PC can reach it. Set remote.host in config.json to this PC\u2019s Wi-Fi or VPN address to use it from other devices, or remote.publicUrl for a VPN name.'
    : `Open ${r.url} on the phone or another computer (same Wi-Fi or a VPN), accept the certificate if its SHA-256 matches ${r.fingerprint}, paste the token once, then Add to Home Screen. A VPN kill switch on the phone blocks the home network.`;
  return card('Phone and other devices', item({ icon: 'phone', title: r.url, sub, tail: pill(r.running ? 'On' : 'Off', r.running ? 'mint' : 'amber') })
    + `<div class="actions">${btn('Copy token', { act: 'copyToken' }, 'btn', 'lock')}</div>`);
}
function settings(D) {
  const st = D.state?.settings || {}, c = D.coach || {}, q = c.quietHours || st.coach?.quietHours || [23, 7];
  const hh = (h) => `${String(h).padStart(2, '0')}:00`;
  const NOTE = { watch: 'Observe and suggest next steps. Agents only read.', assist: 'Use tools within the permissions you grant; risky steps ask first.', master: 'Broad automation. At the PC, auto mode decides; risky steps still ask while you are away.' };
  return head('Settings', 'settings', '')
    + `<div class="pile"><div class="split">${card('Access level', `${choices('level', [['watch', 'Watch'], ['assist', 'Assist'], ['master', 'Master']], st.level, 'Access level')}
      <p class="caption">${esc(NOTE[st.level] || '')}</p>
      ${item({ icon: 'shield', title: 'Approval gates', sub: `Installs, sends, publishing, payments, credentials.${(st.alwaysAllow || []).length ? ` Always allowed: ${st.alwaysAllow.join(', ')}.` : ''}`, tail: (st.alwaysAllow || []).length ? btn('Clear "always"', { act: 'clearAlways' }, 'link') : link('#approvals', 'Review', 'link') })}
      <details><summary>Hands and senses</summary><div class="more">${Object.entries(TOOLS).map(([k, l]) => item({ icon: 'eye', title: l, tail: toggle(st.tools?.[k], { tool: k }, l) })).join('')}
        ${item({ icon: 'eye', title: 'Look at my screen when I ask', sub: '"pc look <question>" in the quick bar sends one picture of the window you are in to Claude, then deletes it. Never blocked apps, games or work apps.', tail: toggle(st.look?.enabled !== false, { stream: 'look' }, 'Look at my screen when I ask') })}</div></details>
      <p class="caption">Never touched: Windows, Program Files, Ollie itself. Deletes go to the Recycle Bin.</p>`)}
    ${card('Coaching limits', `<form data-form="quiet" class="timeedit"><label class="field">Quiet from<input name="from" type="time" step="3600" value="${hh(q[0])}"></label><label class="field">Until<input name="to" type="time" step="3600" value="${hh(q[1])}"></label>
      <label class="field">Daily report<input name="report" type="time" step="3600" value="${hh(c.dailyReportHour ?? 21)}"></label><button class="btn">Save times</button></form>
      ${item({ icon: 'pause', title: 'Stop phrase', sub: `"ollie stand down" pauses nudges and blocking for two hours.${c.customPhrase ? ' A custom phrase is set too.' : ''}`, tail: pill(c.standingDown ? 'Paused' : 'Ready', c.standingDown ? 'amber' : '') })}
      <details><summary>Set a custom stop phrase</summary><div class="more"><form data-form="phrase"><label class="field">At least 3 words<input name="phrase" type="password" autocomplete="off"></label><div class="actions"><button class="btn">Set phrase</button></div></form></div></details>
      ${calendarRow(D)}
      <details><summary>Apps a focus block closes</summary><div class="more">${(c.blockList || st.coach?.blockList || []).length ? `<p class="caption">${esc((c.blockList || st.coach?.blockList).join(', '))}</p>` : empty('No apps on the block list yet.')}</div></details>${link('#coach', 'Open Coach', 'link')}`)}</div>
    ${card('Streams', ['mind', 'coach', 'scout', 'upgrade', 'fleet'].map((k) => {
      const name = { mind: 'Mind', coach: 'Coach', scout: 'Scout', upgrade: 'Upgrades', fleet: 'Fleet' }[k];
      return item({ icon: { mind: 'mind', coach: 'coach', scout: 'scout', upgrade: 'upgrades', fleet: 'fleet' }[k], title: name, sub: STREAM_NOTE[k], tail: k === 'fleet' ? pill(st[k]?.enabled ? 'On' : 'Off', st[k]?.enabled ? 'mint' : '') : toggle(st[k]?.enabled, { stream: k }, name) });
    }).join('')
      + item({ icon: 'eye', title: 'Pet eyes follow the cursor', tail: toggle(st.visuals?.trackCursor, { visual: 'trackCursor' }, 'Pet eyes follow the cursor') }))}
    ${remoteRow(D)}</div>`;
}

// The new pc commands, word for word from each stream's command.help in src/core (pages.test checks they still match).
export const GUIDE_COMMANDS = [
  ['Your day', [['pc today', 'today\'s tasks, numbered'], ['pc did <n> / pc skip <n> / pc later <n>', 'task n done, skipped, or moved to tomorrow'], ['pc busy / pc free', 'a lighter day / a few more tasks'],
    ['pc when <time or cue>', 'when you will start the first open task (pc when 10:00, pc when after lunch)'], ['pc next <text>', 'the one thing next week must include']]],
  ['Level', [['pc level', 'your Level, XP and Rank'], ['pc claim <kind> <link or ID> [title]', 'claim an achievement (pc claim for the kinds)']]],
  ['What Ollie knows', [['pc forget <words>', 'find what Ollie remembers about that'], ['pc forget <n>', 'forget one of that list']]],
];
const GUIDE_NEW = [
  ['Your day', [
    ['spark', 'Today', 'A short list each morning toward your goals and promises.', link('#home', 'Home', 'link')],
    ['clock', 'The morning plan', 'Reply with when you’ll start task 1; a time gets one reminder, a cue like “after lunch” shows on Today.', kbd('pc when 10:00')],
    ['smile', 'The slime bubble', 'Hover the pet for today’s progress and the next task. When you sit down, it may show the top task in a bubble.', ''],
    ['moon', 'The 21:00 close-out', 'What you did, XP today and tomorrow’s first task. A WhatsApp line instead when you’re away.', ''],
    ['chart', 'The Sunday review', 'The week in numbers and one question. Your answer goes on next week’s list.', kbd('pc next <text>')]]],
  ['Level', [
    ['chart', 'Level, claims and bosses', 'Done tasks and focus earn XP. Claims with proof raise your Rank; each goal is a boss to beat.', link('#levels', 'Open Level', 'link')],
    ['settings', 'Motivation', 'Each part of the level system, the nudges, the close-out and the review has its own switch.', link('#motivation', 'Open Motivation', 'link')]]],
  ['Everywhere', [
    ['phone', 'Phone app', 'Today, Needs you, Level and chat on the same Wi-Fi or a VPN. Settings → Phone and other devices has the address and token.', link('#settings', 'Open Settings', 'link')],
    ['box', 'Plugins', 'Your own commands, from a folder in %APPDATA%\\Ollie\\plugins.', link('#plugins', 'Open Plugins', 'link')],
    ['cmd', 'Answers in the quick bar', 'Questions and pc commands answer right in the bar. Esc closes it; “Open in chat” keeps the thread.', ''],
    ['lock', 'What Ollie knows', 'Everything Ollie keeps about you, where it came from, and Edit or Forget on each.', link('#knows', 'Open What Ollie knows', 'link')]]],
];
const cmdTable = () => `<table class="cmdtable"><thead><tr><th scope="col">Command</th><th scope="col">What it does</th></tr></thead>${GUIDE_COMMANDS.map(([g, rows]) =>
  `<tbody><tr><th scope="rowgroup" colspan="2">${esc(g)}</th></tr>${rows.map(([c, w]) => `<tr><td>${kbd(c)}</td><td>${esc(w.replace(/^./, (x) => x.toUpperCase()))}</td></tr>`).join('')}</tbody>`).join('')}</table>`;
function guide(D) {
  return head('Guide', 'file', link('#home', 'Home', 'btn', 'home'))
    + `<div class="split">${GUIDE_NEW.map(([t, rows]) => card(t, rows.map(([icon, title, sub, tail]) => item({ icon, title, sub, tail })).join(''))).join('')}
    ${card('New pc commands', `<p class="caption">Send them in chat, the quick bar or WhatsApp. ${kbd('pc help')} lists every command.</p>${cmdTable()}`)}</div>
    <div class="split">${card('What the colours mean', item({ icon: 'checked', title: 'Green: done', sub: 'Finished work and kept promises.', cls: 'ok' }) + item({ icon: 'live', title: 'Cyan: working now', sub: 'Agents running, scouting, building.' }) + item({ icon: 'alert', title: 'Amber: needs you', sub: 'The bell counts everything waiting on you.', cls: 'warn' }))}
    ${card('Keys and phrases', [[`${D?.hub?.hotkey || 'Control+Space'} (Win+Space works too)`, 'Quick bar anywhere'], ['Click the pet', 'Open this hub'], ['ollie stand down', 'Pause nudges and blocking for 2 h'], ['Stop all (top right)', 'Ends every running agent']].map(([k, d]) => item({ icon: 'cmd', title: k, sub: d })).join(''))}</div>`;
}

// Plugins (core/plugins.mjs): what loaded, its commands with the configured prefix, and why one failed.
function plugins(D) {
  const prefix = D.config?.assistant?.commandPrefix || 'pc', list = D.plugins || [];
  return head('Plugins', 'box', '', ['tools', 'Tools'])
    + `<div class="split">${card('Installed', list.map((p) => item({ icon: p.error ? 'alert' : 'box', title: p.name,
      sub: p.error ? `Not loaded: ${p.error}` : [p.description, (p.commands || []).map((v) => `${prefix} ${v}`).join(', ')].filter(Boolean).join(' · '), cls: p.error ? 'warn' : '' })).join('')
      || empty('No plugins yet. The bundled ones and yours show here with their commands.'), { pillHtml: pill(String(list.length)) })}
    ${card('Add a plugin', `<p class="caption">Put a folder with an index.mjs in %APPDATA%\\Ollie\\plugins and restart Ollie. Its commands work from chat, the quick bar and WhatsApp. Plugins run inside Ollie with its full rights: install only code you trust. Turn one off with plugins.disabled in config.json.</p>`)}</div>`;
}

const ROUTES = {
  mind, thoughtlog, knows, chat, projects: projectsPage, missions, new: newMission, activity: activityPage, goal: goalPage, coach, plan, promise, report, levels: levelsPage, motivation, scout, outreach, inbox,
  upgrades, lab, recovery, fleet, distribution, approvals, tools, senses, mail: mailPage, whatsapp, quick, github, plugins, system, settings, guide,
};
export const PAGES = Object.fromEntries(Object.entries(ROUTES).map(([k, fn]) => [k, offPage(k, fn)]));
