// Life map: click Ollie on the home scene. Work fans out left (projects), Goals right (your active goals with progress).
// Deterministic fans (no force simulation), so the map never jumps around.
// Pure: mapHtml(D, M, W, H, petHtml) returns the overlay's inner HTML; dashboard.mjs owns state M and the clicks.
import { esc, when } from './hub-model.mjs';
import { ic } from './pages.mjs';

const DAY = 864e5;
const day = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
const rel = (t, now) => { const m = Math.max(0, now - t) / 6e4; return !t ? 'never' : m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const left = (due, now) => { const d = Math.ceil((due - now) / DAY); return due < now ? 'overdue' : d <= 1 ? 'due within a day' : `${d} days left`; };
const dueMs = (g) => (g.due ? Date.parse(g.due) || Number(g.due) || 0 : 0);

// Children of a node, on a shallow arc with equal vertical pitch, so labels never overlap (the spec's fan()).
export function fan(parent, n, pitch, outer, inner, H) {
  const s = Math.sign(parent.x) || 1, a = Math.abs(parent.x), D = Math.max(1, outer - a);
  const half = ((n - 1) * pitch) / 2, limit = Math.max(0, H / 2 - 46 - half);
  const cy = Math.max(-limit, Math.min(limit, parent.y));
  return Array.from({ length: n }, (_, i) => {
    const y = cy - half + i * pitch, dy = y - parent.y;
    return { x: parent.x + s * Math.max(inner - a, D - (dy * dy) / (3 * D)), y };
  });
}
// Rank 0 (most recent) sits in the middle of the fan, then alternates above and below.
const centreOut = (n) => { const mid = Math.floor((n - 1) / 2), out = [mid]; for (let k = 1; out.length < n; k++) { if (mid - k >= 0) out.push(mid - k); if (mid + k < n) out.push(mid + k); } return out; };
export const maxSlots = (H) => Math.max(3, Math.min(11, 1 + Math.floor((H - 92) / 62)));

// Every node and edge for the current state M = { work, goals, sel }.
export function mapModel(D, M, W, H) {
  const now = D.now ?? Date.now(), nodes = [], edges = [];
  const add = (n, parent) => { nodes.push(n); if (parent) edges.push({ from: parent, to: n }); return n; };
  const ollie = { key: 'ollie', x: 0, y: 0, w: 112, h: 112 };
  const projects = [...(D.projects?.projects || [])].sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  const goals = (D.mind?.goals || []).filter((g) => g.status !== 'dropped' && g.status !== 'done');

  const work = add({ key: 'work', kind: 'root', tone: 'cyan', icon: 'work', x: -120, y: 0, w: 84, h: 84, label: 'Work', sub: `${projects.length} projects`, open: M.work }, ollie);
  const goalRoot = add({ key: 'goals', kind: 'root', tone: 'violet', icon: 'coach', x: 120, y: 0, w: 84, h: 84, label: 'Goals', sub: `${goals.length} active`, open: M.goals }, ollie);
  const slots = maxSlots(H);

  if (M.work) {
    const shown = projects.length > slots ? projects.slice(0, slots - 1) : projects;
    const pos = fan(work, Math.max(1, shown.length + (projects.length > slots ? 1 : 0)), 62, W / 2 - 112, 270, H), order = centreOut(pos.length);
    shown.forEach((p, r) => {
      const h = r < 3 ? 52 : r < 7 ? 46 : 42, at = pos[order[r]];
      add({ key: `p:${p.id}`, kind: 'leaf', tone: 'cyan', size: r < 3 ? 'big' : r < 7 ? '' : 'quiet', icon: p.git ? 'code' : 'folder', ...at, w: 184, h,
        label: p.name, sub: `${rel(p.lastAt, now)} · ${(p.sessions || []).length} chats`, item: { type: 'project', p } }, work);
    });
    if (projects.length > slots) add({ key: 'p:more', kind: 'more', tone: 'cyan', icon: 'folder', ...pos[order[shown.length]], w: 140, h: 40, label: `+${projects.length - shown.length} more`, href: '#projects' }, work);
    if (!projects.length) add({ key: 'p:none', kind: 'empty', tone: 'cyan', icon: 'folder', ...pos[0], w: 184, h: 46, label: 'No projects found', sub: 'Open Projects to rescan', href: '#projects' }, work);
  }

  if (M.goals) {
    const shown = goals.length > slots ? goals.slice(0, slots - 1) : goals;
    let leaves = shown.map((g) => {
      const due = dueMs(g);
      return { key: `goal:${g.id}`, icon: 'coach', warn: due && due < now ? 'bad' : '', label: g.title, sub: `${Math.round(g.progress || 0)}%${due ? ` · ${left(due, now)}` : ''}`,
        progress: Math.max(0, Math.min(100, Math.round(g.progress || 0))), item: { type: 'goal', g, due } };
    });
    if (goals.length > slots) leaves.push({ key: 'goal:more', kind: 'more', icon: 'coach', label: `+${goals.length - shown.length} more`, href: '#coach' });
    if (!leaves.length) leaves = [{ key: 'goal:none', kind: 'empty', icon: 'edit', label: 'No goals yet', sub: 'Ask Ollie for one in chat', href: '#chat' }];
    const pos = fan(goalRoot, leaves.length, 62, W / 2 - 112, 270, H), order = centreOut(pos.length);
    leaves.forEach((l, r) => add({ kind: 'leaf', tone: 'violet', w: l.kind === 'more' ? 140 : 190, h: 50, ...l, ...pos[order[r]] }, goalRoot));
  }
  return { nodes, edges, sel: nodes.find((n) => n.key === M.sel && n.item) || null };
}

// Edge from the parent's outer side to the child's inner side, as a horizontal-tangent cubic.
function edgePath({ from, to }) {
  const s = Math.sign(to.x - from.x) || 1;
  const x1 = from.x + (s * from.w) / 2, x2 = to.x - (s * to.w) / 2, mx = (x1 + x2) / 2;
  return `M${x1.toFixed(1)} ${from.y.toFixed(1)}C${mx.toFixed(1)} ${from.y.toFixed(1)} ${mx.toFixed(1)} ${to.y.toFixed(1)} ${x2.toFixed(1)} ${to.y.toFixed(1)}`;
}

function cardHtml(n, W, H, D = {}) {
  const it = n.item, wCard = 300, hCard = 200;
  const x = n.x > 0 ? n.x - n.w / 2 - 16 - wCard : n.x + n.w / 2 + 16;
  const lx = Math.max(-W / 2 + 20, Math.min(W / 2 - 20 - wCard, x)), ty = Math.max(-H / 2 + 20, Math.min(H / 2 - 20 - hCard, n.y - 40));
  const b = (label, data, cls = 'btn', icon = '') => `<button type="button" class="${cls}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${icon ? ic(icon) : ''}${esc(label)}</button>`;
  const a = (label, href, cls = 'btn') => `<a class="${cls}" href="${href}">${esc(label)}</a>`;
  let title = n.label, lines = [], acts = '';
  if (it.type === 'project') {
    const p = it.p, s = (p.sessions || [])[0];
    lines = [p.path, `Active ${when(p.lastAt)} · ${(p.sessions || []).length} Claude chats${p.git?.branch ? ` · ${p.git.branch}` : ''}`];
    acts = b('Open folder', { act: 'proj', op: 'folder', id: p.id }, 'cta', 'folder')
      + (s ? b('Open Claude chat', { act: 'proj', op: 'resume', id: p.id, sid: s.id }, 'btn', 'chat') : '')
      + (p.git?.github ? b('GitHub', { act: 'proj', op: 'github', id: p.id }, 'btn', 'publish') : '') + a('All projects', '#projects', 'link');
  } else if (it.type === 'goal') {
    const g = it.g;
    lines = [`${Math.round(g.progress || 0)}% done`, it.due ? `Due ${day(it.due)} · ${left(it.due, D.now ?? Date.now())}` : 'No due date', g.notes || ''].filter(Boolean);
    acts = `<a class="cta" href="#goal" data-goal="${esc(g.id)}">${ic('coach')}Open goal</a>` + a('All goals', '#coach', 'link');
  }
  return `<div class="lm-card tone-${n.tone}" role="dialog" aria-label="${esc(title)}" style="left:${lx.toFixed(0)}px;top:${ty.toFixed(0)}px">
    <button type="button" class="lm-x" data-map="unsel" aria-label="Close details">${ic('close')}</button>
    <h3>${esc(title)}</h3>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}<div class="actions">${acts}</div></div>`;
}

export function mapHtml(D, M, W, H, petHtml = '') {
  const { nodes, edges, sel } = mapModel(D, M, W, H), seen = M.seen || new Set();
  const selPath = new Set();
  for (let k = sel?.key; k;) { selPath.add(k); k = edges.find((e) => e.to.key === k)?.from.key; }
  const svg = edges.map((e) => {
    const hot = e.from.key === 'ollie' || (selPath.has(e.to.key) && (selPath.has(e.from.key) || e.from.key === 'ollie'));
    const isNew = !seen.has(e.to.key), d = edgePath(e);
    return `<g class="lm-edge tone-${e.to.tone}${hot ? ' hot' : ''}${e.from.kind === 'group' ? ' far' : ''}"><path d="${d}" pathLength="1"${isNew ? ' class="draw"' : ''}/>${hot ? `<path class="flow" d="${d}"/>` : ''}</g>`;
  }).join('');
  let stagger = 0;
  const html = nodes.map((n) => {
    const parent = edges.find((e) => e.to === n)?.from || { x: 0, y: 0 };
    const isNew = !seen.has(n.key), delay = isNew ? Math.min(120, 24 * stagger++) : 0;
    const style = `left:${(n.x - n.w / 2).toFixed(0)}px;top:${(n.y - n.h / 2).toFixed(0)}px;width:${n.w}px;height:${n.h}px;--fx:${(parent.x - n.x).toFixed(0)}px;--fy:${(parent.y - n.y).toFixed(0)}px;--d:${delay}ms`;
    const cls = `lm-node lm-${n.kind} tone-${n.tone}${n.size ? ` ${n.size}` : ''}${n.warn ? ` ${n.warn}` : ''}${isNew ? ' new' : ''}${n.key === M.sel ? ' sel' : ''}`;
    const inner = `${ic(n.icon)}<span><strong>${esc(n.label)}</strong>${n.sub ? `<small>${esc(n.sub)}</small>` : ''}</span>${n.progress != null ? `<i class="lm-prog" style="width:${n.progress}%"></i>` : ''}`;
    const title = `${n.label}${n.sub ? ` · ${n.sub}` : ''}`;
    if (n.href) return `<a class="${cls}" style="${style}" href="${n.href}" title="${esc(title)}">${inner}</a>`;
    const data = n.kind === 'root' || n.kind === 'group' ? `data-map="${n.key}" aria-expanded="${!!n.open}"` : `data-map="${n.key}" aria-pressed="${n.key === M.sel}"`;
    return `<button type="button" class="${cls}" style="${style}" ${data} title="${esc(title)}">${inner}</button>`;
  }).join('');
  M.seen = new Set(nodes.map((n) => n.key));
  return `<svg class="lm-edges" viewBox="${-W / 2} ${-H / 2} ${W} ${H}" aria-hidden="true">${svg}</svg>
    <div class="lm-stage"><button type="button" class="lm-ollie" data-map="ollie" aria-label="Close the map (Esc)"><span class="bob">${petHtml}</span></button>${html}${sel ? cardHtml(sel, W, H, D) : ''}</div>
    <p class="lm-hint">Click Work or Goals to branch out · Esc or click Ollie to close</p>`;
}
