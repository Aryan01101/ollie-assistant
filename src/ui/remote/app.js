// Ollie on the phone or another computer: Today, Needs you, Chat and Level over the remote API (same token, same TLS).
// Every API call carries the token from localStorage; it never goes in a URL or the page. All text goes in as textContent.
import { versionWatch } from './fresh.js';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const KEY = 'ollie-token';
const TABS = ['today', 'needs', 'chat', 'level'];
let current = 'today';

class Unauthorised extends Error {}
async function api(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', cache: 'no-store',
    headers: { authorization: `Bearer ${localStorage.getItem(KEY) || ''}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) throw new Unauthorised();
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Ollie said ${r.status}`);
  return j;
}
const say = (t) => { $('toast').textContent = t || ''; };
// A failed call: a bad token goes back to the gate, anything else is shown and the tab stays.
const fail = (e) => (e instanceof Unauthorised ? gate('That token did not work. Copy it again from Settings on the PC.') : say(e.message === 'Failed to fetch' ? 'Can\'t reach Ollie. Same Wi-Fi as the PC, or on its VPN?' : e.message));

function gate(err = '') {
  localStorage.removeItem(KEY);
  $('gate').hidden = false; $('app').hidden = true; $('tabs').hidden = true; $('lv').hidden = true;
  $('gateerr').textContent = err;
}
$('gate').addEventListener('submit', (e) => {
  e.preventDefault();
  localStorage.setItem(KEY, $('tok').value.trim());
  $('tok').value = '';
  start();
});
$('forget').addEventListener('click', (e) => { e.preventDefault(); gate(); });

function tab(name) {
  current = name;
  for (const t of TABS) { const on = t === name; $(`t-${t}`).setAttribute('aria-selected', String(on)); $(`p-${t}`).hidden = !on; }
  say('');
  return load();
}
for (const t of TABS) $(`t-${t}`).addEventListener('click', () => tab(t));

// ---- Today ----
const LABEL = { done: 'Done', skipped: 'Skipped', moved: 'Moved to tomorrow' };
async function loadToday() {
  const d = await api('/day');
  const left = d.tasks.filter((t) => t.status === 'open');
  $('daysub').textContent = d.tasks.length ? `${d.kind} day · ${left.length} of ${d.tasks.length} left` : d.quiet ? 'Quiet hours. Today\'s tasks come when they end.' : 'Nothing planned for today.';
  $('tasks').replaceChildren(...d.tasks.map((t) => {
    const acts = el('div', { className: 'row' }, ...[['did', 'Did it', 'primary'], ['skip', 'Skip', ''], ['later', 'Later', '']].map(([op, l, c]) =>
      el('button', { textContent: l, className: c, onclick: () => act('/day', { op, n: t.n }) })));
    acts.hidden = true;
    const open = t.status === 'open';
    const head = el('button', { className: 'task', type: 'button', disabled: !open, onclick: () => { acts.hidden = !acts.hidden; head.setAttribute('aria-expanded', String(!acts.hidden)); } },
      el('b', { textContent: `${t.n}. ${t.title}` }), el('small', { textContent: [`${t.minutes} min`, LABEL[t.status], t.why].filter(Boolean).join(' · ') }));
    if (open) head.setAttribute('aria-expanded', 'false');
    return el('li', { className: open ? '' : 'done' }, head, ...(open ? [acts] : []));
  }));
}
$('busy').addEventListener('click', () => act('/day', { op: 'busy' }));
$('free').addEventListener('click', () => act('/day', { op: 'free' }));

// ---- Needs you ----
async function loadNeeds() {
  const { cards } = await api('/needs');
  badge(cards.length);
  $('cards').replaceChildren(...(cards.length ? cards.map((c) => el('div', { className: 'card' },
    el('b', { textContent: `#${c.n} ${c.title}` }), el('small', { textContent: [c.category, c.summary].filter(Boolean).join(' · ') }),
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Allow', onclick: () => act('/needs', { n: c.n, allow: true }, 'Allowed.') }),
      el('button', { textContent: 'Deny', onclick: () => act('/needs', { n: c.n, allow: false }, 'Denied.') }))))
    : [el('p', { textContent: 'Nothing is waiting for your OK.' })]));
}
const badge = (n) => { $('badge').hidden = !n; $('badge').textContent = n; };

// ---- Chat ----
const msg = (m) => el('div', { className: `msg${m.role === 'user' ? ' me' : ''}`, textContent: m.text });
let sending = false;
async function loadChat() {
  if (sending) return; // a reply in flight: leave the thread as it is
  const { messages } = await api('/chat');
  $('thread').replaceChildren(...(messages.length ? messages.map(msg) : [el('p', { textContent: 'Ask what Ollie is doing, or anything else. pc commands work here too.' })]));
  $('q').scrollIntoView({ block: 'end' });
}
$('chatform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('q').value.trim();
  if (!text || sending) return;
  $('q').value = '';
  const wait = el('div', { className: 'msg pending', textContent: 'Ollie is thinking…' });
  $('thread').append(msg({ role: 'user', text }), wait);
  sending = true;
  try {
    const { reply } = await api('/chat', { text });
    sending = false;
    await loadChat();
    // Some replies (mail, the stop phrase) are not kept in the thread: show them anyway.
    if (reply && $('thread').lastElementChild?.textContent !== reply) $('thread').append(msg({ role: 'ollie', text: reply }));
  } catch (err) { sending = false; wait.remove(); fail(err); }
});

// ---- Level ----
async function loadLevel() {
  const s = await api('/level');
  $('lv').textContent = `Lv ${s.level}`; $('lv').hidden = false;
  $('lvbig').textContent = `Level ${s.level}`;
  $('xp').max = s.need; $('xp').value = s.into;
  $('xptext').textContent = `${s.into} / ${s.need} XP to Level ${s.level + 1}`;
  $('rank').textContent = `Rank ${s.rank}`;
  $('next').textContent = s.next;
  $('stats').replaceChildren(...Object.entries(s.stats || {}).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: String(v) })]));
}

async function act(path, body, ok) {
  try { const r = await api(path, body); say(r.reply || ok || 'Done.'); await load(); } catch (e) { fail(e); }
}
async function load() {
  try {
    await { today: loadToday, needs: loadNeeds, chat: loadChat, level: loadLevel }[current]();
    if (current !== 'needs') api('/needs').then((r) => badge(r.cards.length), () => {});
  } catch (e) { fail(e); }
}

async function start() {
  if (!localStorage.getItem(KEY)) return gate();
  $('gate').hidden = true; $('app').hidden = false; $('tabs').hidden = false;
  await tab(current);
  if (current !== 'level') api('/level').then((s) => { $('lv').textContent = `Lv ${s.level}`; $('lv').hidden = false; }, () => {});
}
// The PC serves this app, so a new Ollie on the PC is a new app here: offer a reload when the build changes.
const checkVersion = versionWatch(() => fetch('/version', { cache: 'no-store' }).then((r) => r.json()), () => { $('updated').hidden = false; });
$('reload').addEventListener('click', () => location.reload());
checkVersion();
// Fresh numbers when the app comes back to the front, and every 15 s while it is open.
document.addEventListener('visibilitychange', () => { if (document.hidden) return; checkVersion(); if (localStorage.getItem(KEY)) load(); });
setInterval(() => { if (!document.hidden && localStorage.getItem(KEY) && !$('app').hidden) load(); }, 15000);
start();
