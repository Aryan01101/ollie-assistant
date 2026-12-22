import { prose } from '../prose.mjs';
if (!window.ollie) await import('../mock-ollie.mjs');
const { ollie } = window;
const $ = (id) => document.getElementById(id);
const q = $('q');
const list = $('results');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ICON = { calc: '=', alarm: '⏰', app: '▣', file: '📄', folder: '📁', mission: '◆' };

let results = [];
let shownFor = '';
let sel = 0;
let seq = 0;
let timer;
let answering = false; // the bar holds a conversation: Enter sends a follow-up, no search
let windowTitle = '';

function render() {
  list.innerHTML = results.map((r, i) => `<li role="option" id="r${i}" aria-selected="${i === sel}" data-i="${i}">
    <span class="k">${ICON[r.kind] || '•'}</span><span class="t"><div>${esc(r.title)}</div><small>${esc(r.subtitle)}</small></span></li>`).join('');
  q.setAttribute('aria-expanded', results.length > 0);
  q.setAttribute('aria-activedescendant', results.length ? `r${sel}` : '');
  list.children[sel]?.scrollIntoView({ block: 'nearest' });
}

async function lookup(text) {
  const mine = ++seq;
  const r = text.trim() ? await ollie.search(text.trim()) : [];
  if (mine !== seq) return; // a newer keystroke won
  results = r; shownFor = text; sel = 0;
  render();
}

// Questions, chat and pc commands answer here, in the same thread as the companion's Chat; a mission says so and links the hub.
async function ask(text) {
  if (!text.trim()) return;
  const mine = ++seq;
  answering = true; results = []; render();
  q.value = ''; q.placeholder = 'Reply to Ollie…';
  $('answer').hidden = false; $('openhub').hidden = true;
  const me = document.createElement('div'); me.className = 'msg me'; me.textContent = text;
  const wait = document.createElement('div'); wait.className = 'msg ollie pending'; wait.textContent = 'Ollie is thinking…';
  $('thread').append(me, wait); wait.scrollIntoView({ block: 'nearest' });
  let r;
  try { r = await ollie.barAsk(text, !!windowTitle && $('ctxbtn').getAttribute('aria-pressed') === 'true'); }
  catch (e) { r = { reply: `That didn't work: ${e.message}` }; }
  if (mine !== seq) return; // the bar was closed meanwhile; the reply is in the companion's Chat
  wait.className = 'msg ollie';
  wait.innerHTML = r?.started ? prose(`Started: **${r.started}**\nTasks will show on the board.`) : prose(r?.reply ?? ''); // prose() escapes first
  $('openhub').hidden = !r?.started;
  wait.scrollIntoView({ block: 'nearest' });
}

async function run(r) {
  if (!r) return;
  try { Promise.resolve(ollie.track?.('bar', r.kind)).catch(() => {}); } catch {} // the kind only, never the typed text
  if (r.kind === 'mission') return ask(r.payload?.text ?? '');
  try { await ollie.runResult(r); }
  catch (e) { console.error(e); } finally { close(); } // a failed run must not leave the bar stuck open
}
// Hidden by losing focus: start fresh next time, so Enter never acts on stale results.
window.addEventListener('blur', reset);

function reset() {
  q.value = ''; results = []; shownFor = ''; seq++; render();
  answering = false; q.placeholder = 'Open, calculate, remind, or ask Ollie…';
  $('thread').replaceChildren(); $('answer').hidden = true;
}
function close() { reset(); ollie.hideBar(); }

q.addEventListener('input', () => { clearTimeout(timer); if (!answering) timer = setTimeout(() => lookup(q.value), 120); });
q.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') close();
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!results.length) return;
    sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
    render();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    // pc commands (Look: "pc look <question>", "... on my screen") go straight to Ollie, never to an app or file hit.
    if (answering || /^\s*pc\s|\bon (?:my|the) screen\b/i.test(q.value)) return ask(q.value);
    // Enter before the debounce/search caught up: search the current text first so Enter acts on what is typed.
    if (shownFor !== q.value) { clearTimeout(timer); await lookup(q.value); }
    run(results[sel]);
  }
});
list.addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) run(results[li.dataset.i]); });
$('openchat').onclick = () => { ollie.petAction('chat'); close(); };
$('openhub').onclick = () => { ollie.petAction('dashboard'); close(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target !== q) close(); });

// The foreground window when the bar opened (main never sends one that matches blockApps). On by default; a click turns it off.
ollie.onBarContext?.((title) => {
  windowTitle = String(title || '');
  $('ctx').hidden = !windowTitle;
  $('ctxtitle').textContent = windowTitle;
  $('ctxbtn').setAttribute('aria-label', `Include the window ${windowTitle} in the question`);
  $('ctxbtn').setAttribute('aria-pressed', 'true');
});
$('ctxbtn').onclick = () => { const b = $('ctxbtn'); b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); q.focus(); };
window.addEventListener('focus', () => q.focus());
q.focus();
