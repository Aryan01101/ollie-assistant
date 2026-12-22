// Hub: the design's pages, filled from Ollie's live data. Routes are the URL hash (the design's CSS shows the :target page).
// Data comes from the existing handlers (getState, getMind, getCoach, getScout, getUpgrade, getFleet) plus read-only getHub;
// it reloads on every store change and every 5 s while the window is shown.
import { PAGES, goalRing, HEAD_MSG, todayCard, levelCard, whatsNewCard, WHATS_NEW } from './pages.mjs';
import { mapHtml } from './lifemap.mjs';
import { esc, pct, hhmm, needsYou, activity, completed, activeGoals, nextPromise, pushSample, moodOf, moodClass, MAX_AGENTS, when, NAV, TITLES, SECTIONS, sectionOf } from './hub-model.mjs';

if (!window.ollie) await import('../mock-ollie.mjs');
const { ollie } = window;
const $ = (id) => document.getElementById(id);
let D = { state: {}, now: Date.now() };
const ui = { samples: [], results: [], shown: new Map() }; // shown: draft id -> the exact text on screen (Approve sends only that)
const route = () => (location.hash.slice(1) || 'home');

// Usage telemetry: fire-and-forget, never breaks the hub. Only names, never typed text.
const track = (kind, name) => { try { Promise.resolve(ollie.track?.(kind, name)).catch(() => {}); } catch {} };
const safe = (f) => (typeof f === 'function' ? Promise.resolve().then(f).catch(() => null) : Promise.resolve(null));
async function load() {
  const [state, mind, coach, scout, upgrade, fleet, hub, ideas, github, projects, models, day, levels, remote, knows, config, plugins] = await Promise.all([ollie.getState(), safe(ollie.getMind), safe(ollie.getCoach),
    safe(ollie.getScout), safe(ollie.getUpgrade), safe(ollie.getFleet), safe(ollie.getHub), safe(ollie.getIdeas), safe(ollie.getGithub), safe(ollie.getProjects), safe(ollie.getModels), safe(ollie.getDayPlan), safe(ollie.getLevels), safe(ollie.getRemote), safe(ollie.getKnows), safe(ollie.getConfig), safe(ollie.getPlugins)]);
  D = { state, mind, coach, scout, upgrade, fleet, hub, ideas, github, projects, models, day, levels, remote, knows, config, plugins, now: Date.now() };
  pushSample(ui.samples, state.sys, D.now);
}

// ---- sidebar, header, footer and the home scene: always live ----
const icon = (n) => `<svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><use href="#i-${n}"/></svg>`;
$('navList').innerHTML = NAV.map(({ group, items }) => `<div class="navgroup${group === 'pinned' ? ' pinned' : ''}">${group && group !== 'pinned' ? `<p class="navhead">${esc(group)}</p>` : ''}<ul>${items.map((s) =>
  `<li><a href="#${s.id}" data-nav="${s.id}" title="${esc(s.label)}">${icon(s.icon)}<span class="label">${esc(s.label)}</span>${s.id === 'approvals' ? '<b class="badge" id="navBadge" hidden></b>' : ''}</a></li>`).join('')}</ul></div>`).join('');

function renderChrome() {
  const s = D.state, n = needsYou(D), a = activity(D), working = (s.tasks || []).filter((t) => ['working', 'needs_you'].includes(t.status)).length;
  for (const b of [$('bell'), $('navBadge')]) { b.hidden = !n.length; b.textContent = n.length; }
  $('bell').closest('a').setAttribute('aria-label', n.length ? `Needs you: ${n.length}` : 'Needs you: nothing');
  const r = route(), sec = sectionOf(r);
  for (const el of document.querySelectorAll('#navList [data-nav]')) { const on = el.dataset.nav === sec?.id; el.classList.toggle('on', on); if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); }
  const name = D.config?.assistant?.name || 'Ollie';
  $('pageTitle').textContent = TITLES[r] || name;
  document.title = r === 'home' ? name : `${TITLES[r] || r} · ${name}`;
  const tabs = sec?.tabs || [];
  $('subtabs').hidden = !tabs.length;
  const tabHtml = tabs.map((t) => `<a href="#${t}"${t === r ? ' aria-current="page" class="on"' : ''}>${esc(TITLES[t])}</a>`).join('');
  if ($('subtabs')._html !== tabHtml) { $('subtabs').innerHTML = tabHtml; $('subtabs')._html = tabHtml; }
  // The scene acts out the work: the act puts a prop on the pet, the mode picks the caption (working, standby, paused).
  Object.assign(document.body.dataset, { sceneAct: a.act, sceneMode: a.mode }); // not data-act: that attribute marks clickable actions
  $('presenceDot').classList.toggle('away', !!s.away);
  const mindNote = s.yielding?.on ? `yielding: ${s.yielding.reason}` : s.paused ? 'paused' : s.settings?.mind?.enabled === false ? 'mind off' : `next thought ${hhmm(D.mind?.nextBeatAt)}`;
  $('presenceText').textContent = `${s.away ? 'Away' : 'At PC'} · ${mindNote}`;
  $('presenceText').title = s.yielding?.on ? 'Local models are unloaded and screen glances paused so other work gets the RAM and GPU. Missions and approvals keep running. Resumes 3 min after it frees up.' : '';
  [...$('slots').children].forEach((b, i) => b.classList.toggle('on', i < working));
  $('slotText').textContent = `${working}/${MAX_AGENTS}`;
  const sys = s.sys || {}, ram = sys.ram ? pct((sys.ram.used / sys.ram.total) * 100) : null, gpu = sys.gpu ? pct(sys.gpu.util) : null;
  for (const [id, v] of [['mCpu', sys.cpu], ['mGpu', gpu], ['mRam', ram]]) { $(id).style.setProperty('--val', `${v ?? 0}%`); $(id).querySelector('b').textContent = v == null ? '–' : `${v}%`; }
  $('cost').textContent = `$${(s.usage?.costUsd ?? 0).toFixed(2)}`;
  $('levelName').textContent = (s.settings?.level || '–').replace(/^./, (c) => c.toUpperCase());
  if (route() !== 'home') return;
  const c = completed(D);
  $('doneState').href = c.href; $('doneState').classList.toggle('none', !c.count);
  $('doneLabel').textContent = c.label; $('doneLink').textContent = c.link;
  $('nowTitle').textContent = a.title + (a.more > 0 ? ` +${a.more}` : '');
  $('nowDetail').textContent = a.total ? `${a.done} / ${a.total} tasks` : (a.detail || '').slice(0, 60);
  $('nowMeter').style.width = `${a.total ? pct((a.done / a.total) * 100) : 0}%`;
  $('nowMeter').parentElement.hidden = !a.total; // no made-up progress when there is no task count
  $('heroPet').className = `pet ${moodClass(moodOf(D.mind))}`;
  $('todoState').classList.toggle('has', n.length > 0);
  $('todoLabel').textContent = n.length ? `${n.length} thing${n.length > 1 ? 's' : ''} need${n.length > 1 ? '' : 's'} you` : 'All clear';
  $('todoLink').textContent = n.length ? 'Review' : 'Nothing waiting';
  const wn = whatsNewCard(D);
  if ($('whatsNew')._html !== wn) { $('whatsNew').innerHTML = wn; $('whatsNew')._html = wn; $('whatsNew').hidden = !wn; }
  const today = todayCard(D);
  if ($('todayCard')._html !== today) { $('todayCard').innerHTML = today; $('todayCard')._html = today; $('todayCard').hidden = !today; }
  const lv = levelCard(D);
  if ($('levelCard')._html !== lv) { $('levelCard').innerHTML = lv; $('levelCard')._html = lv; $('levelCard').hidden = !lv; }
  $('goalsRow').innerHTML = activeGoals(D).slice(0, 6).map(goalRing).join('');
  const p = nextPromise(D);
  $('promiseText').textContent = p ? `${p.due < D.now ? 'Overdue since' : 'Due'} ${Math.abs(p.due - D.now) < 864e5 ? hhmm(p.due) : when(p.due)} · ${p.text}` : 'No open promises';
}

// ---- the current page ----
const typing = (el) => el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !['checkbox', 'radio'].includes(el.type);
let keepFocus = null; // a live-filter input to put the caret back in after a forced render
function renderPage(force = false) {
  const r = route(), el = $(r);
  if (!PAGES[r] || !el) return;
  if (!force && el.contains(document.activeElement) && typing(document.activeElement)) return; // don't wipe what the user is typing
  if (!force && el.querySelector('textarea[data-rep]:not([hidden])')) return; // a draft is being replaced
  HEAD_MSG.text = ui.msg || '';
  const html = PAGES[r](D, ui);
  if (html === el._html) return; // the 5 s poll: nothing changed, keep focus, open sections and half-typed text
  // Keep what the user opened and typed across a re-render.
  const open = new Set([...el.querySelectorAll('details[open] > summary')].map((x) => x.textContent));
  const typed = ui.keepForms ? [...el.querySelectorAll('form[data-form] [name], [data-rev]')].map((x) => [x.closest('form')?.dataset.form, x.name || x.dataset.rev, x.value]) : [];
  el.innerHTML = html; el._html = html;
  for (const sm of el.querySelectorAll('details > summary')) if (open.has(sm.textContent)) sm.parentElement.open = true;
  for (const [form, name, value] of typed) {
    const x = form ? el.querySelector(`form[data-form="${CSS.escape(form)}"] [name="${CSS.escape(name)}"]`) : el.querySelector(`[data-rev="${CSS.escape(name)}"]`);
    if (x && x.type !== 'password') x.value = value;
  }
  ui.keepForms = false;
  if (r === 'outreach') { ui.shown.clear(); for (const d of D.scout?.outbox || []) ui.shown.set(d.id, d.text); }
  if (keepFocus) { const f = el.querySelector(keepFocus); if (f) { f.focus(); f.setSelectionRange?.(f.value.length, f.value.length); } keepFocus = null; }
}
// ---- life map: click Ollie on the home scene ----
const M = { open: false, work: false, goals: false, sel: null, seen: new Set() };
function renderMap() {
  const el = $('lifemap');
  if (!M.open) return;
  const html = mapHtml(D, M, innerWidth, innerHeight, $('heroPet')?.outerHTML.replace(' id="heroPet"', '') || '');
  if (html === el._html) return;
  const focused = document.activeElement?.closest?.('#lifemap [data-map]')?.dataset.map;
  el.innerHTML = html; el._html = html;
  if (focused) el.querySelector(`[data-map="${CSS.escape(focused)}"]`)?.focus();
}
function openMap(on) {
  const el = $('lifemap');
  if (on) { Object.assign(M, { open: true, work: false, goals: false, sel: null, seen: new Set() }); el.hidden = false; el._html = ''; renderMap(); requestAnimationFrame(() => el.classList.add('on')); el.querySelector('[data-map="work"]')?.focus(); track('page', 'lifemap'); return; }
  M.open = false; el.classList.remove('on');
  setTimeout(() => { if (!M.open) { el.hidden = true; el.innerHTML = ''; el._html = ''; } }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260);
}
document.addEventListener('click', (e) => {
  if (!M.open && e.target.closest('.now .bob, [data-map="open"]')) { e.preventDefault(); return openMap(true); }
  const t = e.target.closest('#lifemap [data-map]');
  if (!t) { if (M.open && e.target.closest('#lifemap a[href^="#"]')) openMap(false); return; }
  const k = t.dataset.map;
  if (k === 'ollie') return openMap(false);
  if (k === 'unsel') M.sel = null;
  else if (k === 'work' || k === 'goals') { M[k] = !M[k]; M.sel = null; }
  else M.sel = M.sel === k ? null : k;
  renderMap();
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !M.open) return;
  e.preventDefault();
  if (M.sel) { const k = M.sel; M.sel = null; renderMap(); $('lifemap').querySelector(`[data-map="${CSS.escape(k)}"]`)?.focus(); } else openMap(false);
});
window.addEventListener('resize', () => { if (M.open) renderMap(); });
window.addEventListener('hashchange', () => { if (M.open) openMap(false); });

const render = (force) => { renderChrome(); renderPage(force); renderMap(); };
const refresh = async (force) => { await load(); render(force); };
const say = (m) => { ui.msg = typeof m === 'string' ? m : m?.error || (m === false ? 'That did not work.' : m === null ? 'Nothing changed (already there?).' : ''); };
// A failed action keeps the forms as typed so the user can fix and resend.
const act = async (p, force = true) => {
  try { const r = await p; say(r); ui.keepForms = r === false || r === null || !!r?.error; } catch (e) { say(String(e?.message || e)); ui.keepForms = true; }
  await refresh(force);
};

window.addEventListener('hashchange', () => { track('page', route()); ui.msg = ''; render(true); if (route() !== 'home') $(route())?.focus({ preventScroll: true }); window.scrollTo(0, 0); });

// ---- actions: every button calls the real handler ----
async function think(b) {
  const sheet = $('think');
  if (b) b.disabled = true;
  $('thinkBody').innerHTML = '<p class="caption">Thinking… Ollie reads your goals and recent activity, then writes to its journal.</p>';
  sheet.showPopover?.();
  let j = null;
  try { j = await ollie.mindThink(); } catch (e) { $('thinkBody').innerHTML = `<p class="caption">${esc(e.message)}</p>`; }
  await refresh(true);
  if (j?.text) $('thinkBody').innerHTML = `<section class="card"><div class="sectitle"><h2>${esc(j.kind === 'skipped' ? 'Skipped' : 'Latest thought')}</h2><span class="pill">${esc(hhmm(j.at))}</span></div><p>${esc(j.text)}</p></section>`;
  if (b) b.disabled = false;
}

// ---- Ctrl+K command palette: a <dialog> with a combobox over a listbox. "Go to" every route, then the main actions. ----
const go = (r) => () => { location.hash = `#${r}`; };
const PAL = [
  ...['home', ...SECTIONS.flatMap((s) => [s.id, ...(s.tabs || []), ...(s.more || [])])].filter((r, i, a) => a.indexOf(r) === i)
    .map((r) => ({ group: 'Go to', label: TITLES[r], hint: sectionOf(r)?.id !== r ? TITLES[sectionOf(r)?.id] : '', icon: (SECTIONS.find((s) => s.id === r) || sectionOf(r))?.icon || 'arrow', run: go(r) })),
  { group: 'Actions', label: 'Chat with Ollie', icon: 'chat', run: go('chat') },
  { group: 'Actions', label: 'Open quick bar', icon: 'cmd', run: go('quick') },
  { group: 'Actions', label: 'Think now', icon: 'spark', run: () => think() },
  { group: 'Actions', label: 'Open life map', icon: 'chart', run: () => openMap(true) },
  { group: 'Actions', label: 'Stop all agents', icon: 'stop', run: () => act(ollie.stop('all')) },
];
const pal = { list: [], i: 0 };
function palRender() {
  const q = $('palInput').value.trim().toLowerCase();
  pal.list = PAL.filter((x) => `${x.label} ${x.hint || ''} ${x.group}`.toLowerCase().includes(q));
  pal.i = Math.min(pal.i, Math.max(0, pal.list.length - 1));
  let html = '', g = '';
  pal.list.forEach((x, i) => {
    if (x.group !== g) { g = x.group; html += `<li role="presentation" class="palgroup">${esc(g)}</li>`; }
    html += `<li role="option" id="pal-${i}" data-pal="${i}" aria-selected="${i === pal.i}">${icon(x.icon)}<span>${esc(x.label)}</span>${x.hint ? `<small>${esc(x.hint)}</small>` : ''}</li>`;
  });
  $('palList').innerHTML = html || '<li role="presentation" class="palempty">No page or action matches. Try a shorter word.</li>';
  if (pal.list.length) { $('palInput').setAttribute('aria-activedescendant', `pal-${pal.i}`); $(`pal-${pal.i}`).scrollIntoView({ block: 'nearest' }); } else $('palInput').removeAttribute('aria-activedescendant');
}
function palOpen() { $('palInput').value = ''; pal.i = 0; palRender(); $('palette').showModal(); $('palInput').focus(); track('page', 'palette'); }
function palRun(i) { const x = pal.list[i]; if (!x) return; $('palette').close(); track('act', `palette-${x.label}`); x.run(); }
$('openPalette').addEventListener('click', palOpen);
$('palInput').addEventListener('input', () => { pal.i = 0; palRender(); });
$('palInput').addEventListener('keydown', (e) => {
  const n = pal.list.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (n) { pal.i = (pal.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; palRender(); } }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); pal.i = e.key === 'Home' ? 0 : Math.max(0, n - 1); palRender(); }
  else if (e.key === 'Enter') { e.preventDefault(); palRun(pal.i); }
});
$('palList').addEventListener('click', (e) => { const o = e.target.closest('[data-pal]'); if (o) palRun(Number(o.dataset.pal)); });
$('palette').addEventListener('click', (e) => { if (e.target === $('palette')) $('palette').close(); }); // click on the backdrop
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); if ($('palette').open) $('palette').close(); else palOpen(); }
});

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act],[data-card],[data-opp],[data-ob],[data-fleet],button[data-mail],[data-goal],#stopAll');
  if (!t) return;
  const d = t.dataset;
  track('act', d.act || d.opp || d.card || d.ob || d.fleet || (d.mail && 'mail') || (d.goal && 'goal') || 'stopall');
  if (t.id === 'stopAll') return act(ollie.stop('all'));
  if (d.goal) { ui.goal = d.goal; if (route() === 'goal') render(true); return; }
  if (d.card) return act(ollie.answerCard(d.id, d.card !== 'deny', d.card === 'always'));
  if (d.opp) return act(ollie.oppAction(d.id, d.opp));
  if (d.fleet) {
    try { ui.token = (await ollie.fleetAction(d.fleet))?.token ?? null; ui.fleetError = ''; } catch (err) { ui.fleetError = err.message; }
    return refresh(true);
  }
  if (d.mail) return act(d.mail === 'in' ? ollie.mailSignIn() : ollie.mailSignOut());
  if (d.ob) {
    const id = d.id;
    if (d.ob === 'approve') return act(ollie.outboxAction(id, 'approve', ui.shown.get(id)));
    if (d.ob === 'reject') return act(ollie.outboxAction(id, 'reject'));
    if (d.ob === 'revise') { const how = document.querySelector(`[data-rev="${CSS.escape(id)}"]`)?.value.trim(); return how && act(ollie.outboxAction(id, 'revise', how)); }
    const ta = document.querySelector(`[data-rep="${CSS.escape(id)}"]`);
    if (ta.hidden) { ta.hidden = false; ta.value = ui.shown.get(id) ?? ''; ta.focus(); t.textContent = 'Save my text'; return; }
    return ta.value.trim() && act(ollie.outboxAction(id, 'replace', ta.value));
  }
  switch (d.act) {
    case 'think': return think(t);
    case 'stop': return act(ollie.stop(d.id));
    case 'retry': return act(ollie.retry(d.id));
    case 'open': return ollie.openPath(d.path);
    case 'openUrl': return act(ollie.openUrl(d.url).then(() => ''));
    case 'publishProject': return act(ollie.projectPublish(d.id));
    case 'githubRefresh': return act(ollie.githubRefresh().then(() => 'Refreshed.'));
    case 'pause': return act(ollie.petAction('pauseAll'));
    case 'commit': return act(ollie.commitmentSet(d.id, d.status));
    case 'standdown': return act(ollie.coachStandDown());
    case 'focusEnd': return act(ollie.focusEnd());
    case 'scoutRun': return act(ollie.scoutRun(d.kind).then((r) => (r?.started ? 'Searching. Results come in a few minutes.' : r?.reason || '')));
    case 'pickOpp': ui.opp = d.id; return render(true);
    case 'wish': return act(ollie.wishAction(d.id, d.op));
    case 'idea': return act(ollie.ideaAction(d.id, d.op));
    case 'proj': return act(ollie.projectAction(d.id, d.op, d.sid)); // ids only: the main process looks up every path and URL
    case 'upgrade': return act(ollie.upgradeAction(d.id, d.op)); // install and roll back only open an approval card
    case 'clearAlways': return act(ollie.saveSettings({ alwaysAllow: [] }).then(() => 'Every step asks again.'));
    case 'saveBlockApps': return act(ollie.saveSettings({ blockApps: document.querySelector('[data-input="blockApps"]').value.split(/[\n,]/).map((x) => x.trim()).filter(Boolean) }));
    case 'day': return act(ollie.dayAction(d.op, d.id));
    case 'whatsNew': return act(ollie.saveSettings({ whatsNewSeen: WHATS_NEW }).then(() => ''));
    case 'claimFor': ui.claimGoal = d.id; if (route() === 'levels') render(true); else location.hash = '#levels'; return;
    case 'knows': return act(ollie.knowsAction(d.op, d.key));
    case 'copyToken': return act(ollie.copyRemoteToken());
    case 'calendar': return act(d.op === 'in' ? ollie.calendarSignIn() : ollie.calendarSignOut());
    case 'runResult': { const r = ui.results[Number(d.i)]; if (r) await ollie.runResult(r); ui.results = []; ui.q = ''; return refresh(true); }
  }
});

document.addEventListener('change', (e) => {
  const t = e.target, d = t.dataset, st = D.state.settings || {};
  if (d.chatproj !== undefined) return act(ollie.projectAction(t.value || null, 'chat'));
  if (d.pick === 'level') return act(ollie.saveSettings({ level: t.value }));
  if (d.pick) { ui[d.pick] = t.value; return render(true); }
  if (d.tool) return act(ollie.saveSettings({ tools: { ...st.tools, [d.tool]: t.checked } }));
  if (d.stream === 'coach') return act(ollie.coachSave({ enabled: t.checked }));
  if (d.stream) return act(ollie.saveSettings({ [d.stream]: { ...st[d.stream], enabled: t.checked } }));
  if (d.motivation) return act(ollie.saveSettings({ motivation: { ...st.motivation, [d.motivation]: t.checked } }));
  if (d.visual) return act(ollie.saveSettings({ visuals: { ...st.visuals, [d.visual]: t.checked } }));
  if (d.mail === 'toggle') return act(ollie.mailEnable(t.checked));
  if (d.ask !== undefined || d.tpl !== undefined) {
    const box = t.closest('.workspace').querySelector('textarea[name=text]');
    box.value = d.ask ?? d.tpl; box.focus();
  }
});

// Chat box: Enter sends (as in the companion), Shift+Enter makes a new line.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches?.('form[data-form=chat] textarea')) { e.preventDefault(); e.target.form.requestSubmit(); }
});

let searchTimer = null;
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.input === 'missionQuery') { ui.missionQuery = t.value; keepFocus = '[data-input="missionQuery"]'; renderPage(true); }
  if (t.name === 'q' && route() === 'quick') {
    ui.q = t.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => { ui.results = ui.q.trim() ? await ollie.search(ui.q.trim()) : []; keepFocus = 'input[name=q]'; renderPage(true); }, 250);
  }
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  track('act', `form-${f.dataset.form}`);
  const v = Object.fromEntries(new FormData(f));
  const hour = (s) => Number(String(s).split(':')[0]);
  switch (f.dataset.form) {
    case 'chat': if (v.text.trim()) await act(ollie.chat(v.text.trim())); return; // the re-render clears the box; a failure keeps it
    case 'mission': if (v.text.trim()) { try { await ollie.submit(v.text.trim(), 'chat'); location.hash = '#missions'; } catch (err) { say(String(err?.message || err)); ui.keepForms = true; renderPage(true); } } return;
    case 'goal': { const g = (D.mind?.goals || []).find((x) => x.id === f.dataset.id); return act(ollie.goalSave({ ...g, title: v.title.trim(), due: v.due || null, progress: pct(v.progress), status: v.status, notes: v.notes })); }
    case 'focus': return act(ollie.focusStart(Number(v.min), 'Focus (dashboard)'));
    case 'promise': return act(ollie.commitmentAdd({ text: v.text, due: v.due }).then((r) => (r?.error ? r : `Promise #${r.n}: ${r.text}, due ${when(r.due)}.`)));
    case 'idea': if (v.text.trim()) await act(ollie.ideaAdd(v.text.trim()).then((w) => (w ? `Idea ${w.n} is being judged.` : 'Already on the list.'))); return;
    case 'wish': if (v.t.trim()) await act(ollie.wishAdd({ title: v.t.trim() })); return;
    case 'quiet': return act(ollie.coachSave({ quietHours: [hour(v.from), hour(v.to)], dailyReportHour: hour(v.report) }));
    case 'phrase': return act(ollie.coachSetStopPhrase(v.phrase));
    case 'project': return act(ollie.projectNew({ name: v.name.trim(), brief: v.brief, stack: v.stack })
      .then((p) => `Started ${p.name} in ${p.path}. The build mission is on the Missions board.`));
    case 'claim': return act(ollie.claimAdd({ kind: v.kind, proof: v.proof, title: v.title, goalId: v.goalId || null }).then((r) => { if (typeof r === 'string') ui.claimGoal = null; return r; }));
    case 'owner': return act(ollie.ownerSave(v));
    case 'knowsEdit': return act(ollie.knowsAction('edit', f.dataset.key, v.value));
    case 'search': ui.results = v.q.trim() ? await ollie.search(v.q.trim()) : []; return renderPage(true);
  }
});

// ---- live refresh ----
let pending = null;
ollie.onChange(() => { clearTimeout(pending); pending = setTimeout(() => refresh(false), 100); });
setInterval(() => { if (!document.hidden) refresh(false); }, 5000);
await refresh(true);
track('page', route());

