// Companion panel: the quick floating window next to the pet (made hidden at start, so it appears at once).
// Now: what Ollie is doing and the approvals waiting for you. Chat: a quick conversation.
import { prose } from '../prose.mjs';
if (!window.ollie) await import('../mock-ollie.mjs');

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const html = (tag, props, markup) => { const e = el(tag, props); e.innerHTML = markup; return e; }; // markup must come from prose()
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---- tabs (segmented control) ----
const TABS = ['now', 'chat'];
function tab(name) {
  for (const t of TABS) {
    const b = $(`t-${t}`), on = t === name;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; $(`p-${t}`).hidden = !on;
  }
  $('chatbar').hidden = name !== 'chat';
  if (name === 'chat') { $('q').focus(); loadChat(); }
}
for (const t of TABS) $(`t-${t}`).onclick = () => tab(t);
ollie.onCompanionTab?.((t) => TABS.includes(t) && tab(t));
$('t-now').parentElement.addEventListener('keydown', (e) => {
  const i = TABS.findIndex((t) => $(`t-${t}`) === document.activeElement);
  const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (i < 0 || !d) return;
  const n = TABS[(i + d + TABS.length) % TABS.length]; tab(n); $(`t-${n}`).focus();
});
$('hub').onclick = () => ollie.petAction('dashboard');
$('x').onclick = () => ollie.petAction('companion');
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') ollie.petAction('companion'); });
const scrollEnd = () => { const m = document.querySelector('main'); m.scrollTop = m.scrollHeight; };

// ---- Now ----
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
async function refresh() {
  const s = await ollie.getState();
  const running = s.missions.filter((m) => m.status === 'running').length;
  const cards = s.cards.filter((c) => c.status === 'pending');
  $('now').textContent = s.paused ? 'Paused' : s.yielding?.on ? `Yielding: ${s.yielding.reason}` : running ? `${plural(running, 'mission')} running` : 'Idle';
  $('dot').className = cards.length || s.paused ? 'wait' : running ? 'work' : '';
  $('badge').hidden = !cards.length; $('badge').textContent = cards.length;
  $('t-now').setAttribute('aria-label', cards.length ? `Now, ${plural(cards.length, 'approval')} waiting` : 'Now');
  $('cards').replaceChildren(...cards.map((c) => el('div', { className: 'card appr' },
    el('div', { className: 'sum', textContent: c.summary || `Ollie wants to use ${c.tool}` }),
    el('div', { className: 'det', textContent: [c.tool && `Tool: ${c.tool}`, c.createdAt && `asked ${ago(c.createdAt)}`].filter(Boolean).join(', ') }),
    el('div', { className: 'row' },
      el('button', { textContent: 'Deny', onclick: () => ollie.answerCard(c.id, false) }),
      el('button', { className: 'primary', textContent: 'Allow', onclick: () => ollie.answerCard(c.id, true) })))));
  if (!cards.length) $('cards').replaceChildren(el('div', { className: 'empty', textContent: 'Nothing needs you. Approvals Ollie asks for show up here.' }));
}
// Today's tasks, the same list as the hub's Today card in compact form: Done and Skip here, the rest in the hub.
const about = (m) => (m < 60 ? `${m} min` : `${Math.floor(Math.round(m / 30) / 2)}${Math.round(m / 30) % 2 ? '½' : ''} h`);
const SHUT = { done: 'Done', skipped: 'Skipped', moved: 'Tomorrow' };
async function refreshToday() {
  const p = await ollie.getDayPlan?.().catch(() => null);
  const tasks = p?.day?.tasks || [], left = tasks.filter((t) => t.status === 'open');
  $('todayhead').hidden = $('today').hidden = !p;
  if (!p) return;
  const act = (op, id) => ollie.dayAction(op, id).then(refreshToday);
  $('today').replaceChildren(
    ...(tasks.length ? [el('div', { className: 'daysum', textContent: left.length ? `${plural(left.length, 'task')} left, about ${about(left.reduce((n, t) => n + t.minutes, 0))}` : 'All done for today.' })] : []),
    ...tasks.map((t) => el('div', { className: `task${t.status === 'open' ? '' : ' closed'}` },
      el('div', {}, el('b', { textContent: t.title }), el('small', { textContent: `${about(t.minutes)} · ${t.why}` })),
      ...(t.status === 'open'
        ? [el('button', { className: 'ghost', textContent: 'Skip', ariaLabel: `Skip: ${t.title}`, onclick: () => act('skip', t.id) }),
          el('button', { textContent: 'Done', ariaLabel: `Done: ${t.title}`, onclick: () => act('done', t.id) })]
        : [el('span', { className: `state${t.status === 'done' ? ' ok' : ''}`, textContent: SHUT[t.status] || t.status })]))));
  if (!tasks.length) $('today').replaceChildren(el('div', { className: 'empty', textContent: p.quiet ? 'Quiet hours. Today’s tasks come when they end.' : (new Date().getHours() >= 20 ? 'Too late to start something new. Tomorrow’s tasks come in the morning.' : 'Nothing planned for today.') }));
}
ollie.onChange(() => { refresh(); refreshToday(); });
refresh(); refreshToday();

// ---- Chat (oldest first) ----
const chatEmpty = () => { if (!$('chatlog').children.length) $('chatlog').append(el('div', { className: 'empty', id: 'chatempty', textContent: 'Ask what Ollie is doing, or anything else.' })); };
const msg = (m) => (m.role === 'user' ? el('div', { className: 'msg me', textContent: m.text }) : html('div', { className: 'msg ollie' }, prose(m.text ?? '')));
// The thread so far (the same chats store as the hub, WhatsApp-started chats included), reloaded whenever Chat opens.
async function loadChat() {
  const s = await ollie.getState().catch(() => null);
  if (!s || $('chatlog').querySelector('.pending')) return; // a reply in flight: leave the thread as it is
  $('chatlog').replaceChildren(...[...(s.chats || [])].filter((m) => m.text).sort((a, b) => a.at - b.at).slice(-30).map(msg));
  chatEmpty(); scrollEnd();
}
loadChat();
async function send() {
  const text = $('q').value.trim(); if (!text) return;
  $('q').value = '';
  $('chatempty')?.remove();
  $('chatlog').append(el('div', { className: 'msg me', textContent: text }));
  const wait = el('div', { className: 'msg ollie pending', textContent: 'Thinking…' });
  $('chatlog').append(wait); scrollEnd();
  const r = await ollie.chat(text).catch((e) => ({ reply: `Couldn't reach Ollie: ${e.message}` }));
  wait.replaceWith(html('div', { className: 'msg ollie' }, prose(r?.reply ?? ''))); scrollEnd();
}
$('send').onclick = send;
$('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });

window.__companion = { tab }; // for the end-to-end test
