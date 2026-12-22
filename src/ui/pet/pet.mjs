import { expression, lookAt, onBlob as hit, fps, CYAN, WARN, NAG } from './face.mjs';
if (!window.ollie) await import('../mock-ollie.mjs');
const { ollie } = window;
const cv = document.getElementById('pet');
const g = cv.getContext('2d');
const bubbleEl = document.getElementById('bubble');
const menu = document.getElementById('menu');

const CX = 100, BASE = 172, R = 50;
let pet = { state: 'idle', count: 0, bubble: '', mood: 'content', reaction: null };
let blob = { cx: CX, cy: 140, rx: R, ry: R }; // last drawn body, for hit-testing
let hover = false, interactive = false;
let cursor = null, movedAt = -1e9; // cursor relative to this window, from main's petCursor feed
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

ollie.onPetState((s) => {
  pet = { ...pet, ...s }; showBubble();
  if ('paused' in s) menu.querySelector('[data-a=pauseAll]').textContent = s.paused ? 'Resume' : 'Pause all'; // pauseAll toggles
});
ollie.onPetCursor?.((p) => { cursor = p; movedAt = performance.now(); });
// config.json pet.color: a #rrggbb body colour (alpha() appends two hex digits, so nothing else is accepted).
let petColor = '';
ollie.getConfig?.().then((c) => { if (/^#[0-9a-f]{6}$/i.test(c?.pet?.color || '')) petColor = c.pet.color; }, () => {});

// ---- drawing ----
const alpha = (c, a) => c + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');

function bodyPath(t, cx, cy, rx, ry) {
  g.beginPath(); // wobbly: a circle with sine ripples and a flattened bottom
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    const r = 1 + 0.045 * Math.sin(3 * a + t * 2.2) + 0.025 * Math.sin(5 * a - t * 3.1);
    const y = Math.sin(a) * r;
    g.lineTo(cx + Math.cos(a) * r * rx, cy + (y > 0 ? y * 0.62 : y) * ry);
  }
}

function body(t, { color, glow, sx, sy, hop }) {
  const rx = R * sx, ry = R * sy;
  const cy = BASE - ry * 0.62 - hop;
  blob = { cx: CX, cy, rx, ry };
  // additive halo: three soft layers so the glow blooms instead of looking like a flat disc
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const [r0, r1, a] of [[0.2, 1.9, 0.22], [0.4, 1.35, 0.25], [0.6, 1.05, 0.3]]) {
    const h = g.createRadialGradient(CX, cy, R * r0, CX, cy, R * r1);
    h.addColorStop(0, alpha(color, a * glow)); h.addColorStop(1, alpha(color, 0));
    g.fillStyle = h; g.fillRect(0, 0, 200, 200);
  }
  g.restore();
  // ground shadow
  g.fillStyle = '#00000055';
  g.beginPath(); g.ellipse(CX, BASE + 3, rx * (0.9 - hop / 120), 5, 0, 0, Math.PI * 2); g.fill();
  bodyPath(t, CX, cy, rx, ry);
  const fill = g.createRadialGradient(CX - rx * 0.35, cy - ry * 0.45, 4, CX, cy, rx * 1.15);
  fill.addColorStop(0, '#e8fdff'); fill.addColorStop(0.35, alpha(color, 0.93)); fill.addColorStop(1, alpha(color, 0.53));
  g.save();
  g.shadowColor = color; g.shadowBlur = Math.min(40, 22 * glow);
  g.fillStyle = fill; g.fill();
  g.restore();
  g.strokeStyle = '#ffffff55'; g.lineWidth = 1.5; g.stroke();
  // inner core and slow drifting motes, clipped to the body
  g.save(); g.clip(); g.globalCompositeOperation = 'lighter';
  const core = g.createRadialGradient(CX, cy + ry * 0.1, 2, CX, cy + ry * 0.1, rx * 0.7);
  core.addColorStop(0, alpha('#ffffff', 0.3 * glow)); core.addColorStop(1, '#ffffff00');
  g.fillStyle = core; g.fillRect(CX - rx, cy - ry, rx * 2, ry * 2);
  for (let i = 0; i < 5; i++) {
    const a = t * (0.25 + i * 0.07) + i * 1.9;
    const px = CX + Math.cos(a) * rx * (0.35 + 0.1 * i), py = cy + ry * 0.15 + Math.sin(a * 1.3) * ry * 0.35;
    g.fillStyle = alpha('#ffffff', 0.25 + 0.2 * Math.sin(t * 2 + i));
    g.beginPath(); g.arc(px, py, 1.6 + (i % 2), 0, Math.PI * 2); g.fill();
  }
  g.restore();
  // gloss
  g.fillStyle = '#ffffff99';
  g.beginPath(); g.ellipse(CX - rx * 0.42, cy - ry * 0.5, 9, 5, -0.6, 0, Math.PI * 2); g.fill();
  return { cx: CX, cy, rx, ry, top: cy - ry };
}

function face(t, b, x) {
  const s = pet.state, { h, squint, brow } = x.eyes;
  const ex = b.rx * 0.32, ey = b.cy - b.ry * 0.08;
  // no cursor: the old fixed glances for looking and researching
  const idle = { x: s === 'looking' ? 4 : s === 'researching' ? 3 : 0, y: s === 'looking' ? -3 : 0 };
  const blink = (t % 4.2) < 0.12;
  const INK = '#062431';
  g.strokeStyle = INK; g.fillStyle = INK; g.lineWidth = 3; g.lineCap = 'round';
  for (const side of [-1, 1]) {
    const cxE = b.cx + side * ex, eh = h * (1 - squint * 0.6);
    const p = cursor ? lookAt(cursor, { x: cxE, y: ey }) : idle;
    const px = cxE + p.x, py = ey + p.y;
    g.beginPath();
    if (squint >= 1 && s === 'sleeping') g.arc(cxE, ey - 2, 6, 0.15 * Math.PI, 0.85 * Math.PI);
    else if (squint >= 1) g.arc(cxE, ey + 3, 6, 1.15 * Math.PI, 1.85 * Math.PI); // happy ^ ^
    else if (blink) { g.moveTo(cxE - 6, ey); g.lineTo(cxE + 6, ey); }
    else {
      g.ellipse(px, py, 6, eh, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(px + 2, py - eh * 0.4, 2.2, 0, Math.PI * 2); g.fill(); g.fillStyle = INK;
    }
    g.stroke();
    if (Math.abs(brow) > 0.05) { // inner end is the one towards the middle
      const yb = ey - h - 5;
      g.beginPath(); g.lineWidth = 2.5;
      g.moveTo(cxE + side * 7, yb + brow * 2); g.lineTo(cxE - side * 7, yb - brow * 5); g.stroke();
      g.lineWidth = 3;
    }
  }
  // cheeks
  g.fillStyle = '#ff7fae55';
  for (const side of [-1, 1]) { g.beginPath(); g.ellipse(b.cx + side * b.rx * 0.55, ey + 11, 7, 4, 0, 0, Math.PI * 2); g.fill(); }
  // mouth
  const my = ey + 14;
  g.beginPath(); g.lineWidth = 2.5; g.fillStyle = INK;
  switch (x.mouth) {
    case 'o': g.ellipse(b.cx, my, 3.5, 4.5, 0, 0, Math.PI * 2); g.fill(); break;
    case 'grin': g.moveTo(b.cx - 8, my - 3); g.quadraticCurveTo(b.cx, my - 1, b.cx + 8, my - 3); g.quadraticCurveTo(b.cx, my + 11, b.cx - 8, my - 3); g.fill(); break;
    case 'frown': g.arc(b.cx, my + 6, 6, 1.2 * Math.PI, 1.8 * Math.PI); g.stroke(); break;
    case 'flat': g.moveTo(b.cx - 5, my); g.lineTo(b.cx + 5, my); g.stroke(); break;
    case 'wobble': for (let i = 0; i <= 10; i++) g.lineTo(b.cx - 7 + i * 1.4, my + Math.sin(i * 1.6 + t * 6) * 1.6); g.stroke(); break;
    default: g.arc(b.cx, my - 3, 5, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
  }
}

const AURA = {
  sparkle: (t, b) => PROPS.celebrating(t, b),
  flame(t, b) { // flickering tongues rising off the head, added on top of the glow
    g.save(); g.globalCompositeOperation = 'lighter';
    for (let i = -2; i <= 2; i++) {
      const fx = b.cx + i * b.rx * 0.32, base = b.top + 10 + Math.abs(i) * 6;
      const hgt = 22 + 10 * Math.sin(t * 9 + i * 2.1) - Math.abs(i) * 4;
      const f = g.createLinearGradient(fx, base, fx, base - hgt);
      f.addColorStop(0, '#ff5a1f99'); f.addColorStop(0.6, '#ffb34777'); f.addColorStop(1, '#ffe37a00');
      g.fillStyle = f; g.beginPath();
      g.moveTo(fx - 8, base); g.quadraticCurveTo(fx - 6, base - hgt * 0.6, fx + Math.sin(t * 7 + i) * 3, base - hgt);
      g.quadraticCurveTo(fx + 6, base - hgt * 0.6, fx + 8, base); g.fill();
    }
    g.restore();
  },
  rain(t, b) { // small grey cloud and falling drops
    const x = b.cx, y = Math.max(16, b.top - 22);
    g.fillStyle = '#8a9aa6';
    for (const [dx, dy, r] of [[-12, 2, 9], [0, -3, 11], [12, 2, 9]]) { g.beginPath(); g.arc(x + dx, y + dy, r, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = '#9fd8ffaa'; g.lineWidth = 1.5;
    for (let i = 0; i < 5; i++) {
      const p = (t * 1.2 + i / 5) % 1, dx = -14 + i * 7;
      g.beginPath(); g.moveTo(x + dx, y + 10 + p * 18); g.lineTo(x + dx - 1, y + 14 + p * 18); g.stroke();
    }
  },
};

const PROPS = {
  coding(t, b) { // tiny keyboard with blinking keys
    const x = b.cx - 30, y = BASE - 12;
    g.fillStyle = '#0b1a24'; g.strokeStyle = CYAN; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(x, y, 60, 16, 4); g.fill(); g.stroke();
    for (let r = 0; r < 2; r++) for (let c = 0; c < 8; c++) {
      const lit = Math.floor(t * 9 + c * 3 + r * 5) % 11 === 0;
      g.fillStyle = lit ? '#ffffff' : CYAN + '88';
      g.fillRect(x + 4 + c * 6.8, y + 3 + r * 6, 4.5, 3.5);
    }
  },
  researching(t, b) { // magnifier held at the side
    const x = b.cx + b.rx + 2, y = b.cy - 4 + Math.sin(t * 2) * 3;
    g.strokeStyle = '#cfeef7'; g.lineWidth = 3.5;
    g.beginPath(); g.moveTo(x + 8, y + 9); g.lineTo(x + 19, y + 21); g.stroke();
    g.fillStyle = '#3ee0ff33'; g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.fill(); g.stroke();
    g.strokeStyle = '#ffffffaa'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 7, 1.1 * Math.PI, 1.5 * Math.PI); g.stroke();
  },
  rendering(t, b) { // paintbrush with colour-cycling tip and paint dots
    const x = b.cx - b.rx - 6, y = b.cy + 4, hue = (t * 80) % 360;
    g.strokeStyle = '#c08a52'; g.lineWidth = 4; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - 6, y + 22); g.lineTo(x + 6, y - 6); g.stroke();
    g.fillStyle = `hsl(${hue} 95% 65%)`; g.beginPath(); g.ellipse(x + 8, y - 12, 4.5, 8, 0.4, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 3; i++) {
      const p = (t * 0.8 + i / 3) % 1;
      g.fillStyle = `hsl(${(hue + i * 120) % 360} 95% 65% / ${1 - p})`;
      g.beginPath(); g.arc(x + 12 + p * 14, y - 14 - p * 22 + i * 4, 2.5, 0, Math.PI * 2); g.fill();
    }
  },
  thinking(t, b) { // rotating swirl above the head
    const x = b.cx, y = b.top - 18;
    g.strokeStyle = CYAN; g.lineWidth = 2.5; g.lineCap = 'round';
    g.save(); g.shadowColor = CYAN; g.shadowBlur = 8; g.beginPath();
    for (let i = 0; i <= 40; i++) { const a = i * 0.32 + t * 3, r = i * 0.33; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.8); }
    g.stroke(); g.restore();
  },
  sleeping(t, b) { // floating Zzz
    g.fillStyle = '#cfeef7'; g.font = 'bold 14px Segoe UI, sans-serif';
    for (let i = 0; i < 3; i++) {
      const p = (t * 0.35 + i / 3) % 1;
      g.globalAlpha = Math.sin(p * Math.PI);
      g.font = `bold ${10 + p * 8}px Segoe UI, sans-serif`;
      g.fillText('z', b.cx + b.rx * 0.5 + p * 22, b.top - p * 34 + 6);
    }
    g.globalAlpha = 1;
  },
  looking(t, b) { // small eye icon
    const x = b.cx + b.rx * 0.95, y = b.top - 6;
    g.save(); g.shadowColor = CYAN; g.shadowBlur = 10;
    g.fillStyle = '#071219'; g.strokeStyle = CYAN; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x - 13, y); g.quadraticCurveTo(x, y - 11, x + 13, y); g.quadraticCurveTo(x, y + 11, x - 13, y); g.fill(); g.stroke();
    g.fillStyle = CYAN; g.beginPath(); g.arc(x + Math.sin(t * 2) * 2, y, 4, 0, Math.PI * 2); g.fill();
    g.restore();
  },
  launching(t, b) { // little arm pointing up-right
    const x = b.cx + b.rx * 0.85, y = b.cy - 4;
    g.strokeStyle = CYAN; g.lineWidth = 6; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - 4, y + 4); g.lineTo(x + 14, y - 14); g.stroke();
    g.strokeStyle = '#ffffff'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(x + 20, y - 22); g.lineTo(x + 30, y - 32); g.moveTo(x + 22, y - 32); g.lineTo(x + 30, y - 32); g.lineTo(x + 30, y - 24); g.stroke();
  },
  celebrating(t, b) { // twinkling sparkles
    const spots = [[-60, -30], [58, -40], [-42, -62], [40, -70], [0, -84], [66, 0], [-68, 4]];
    spots.forEach(([dx, dy], i) => {
      const s = 3 + 4 * Math.abs(Math.sin(t * 4 + i * 1.7));
      const x = b.cx + dx, y = b.cy + dy;
      g.fillStyle = i % 2 ? '#ffffff' : (i % 3 ? CYAN : '#ffe37a');
      g.beginPath();
      g.moveTo(x, y - s); g.quadraticCurveTo(x, y, x + s, y); g.quadraticCurveTo(x, y, x, y + s);
      g.quadraticCurveTo(x, y, x - s, y); g.quadraticCurveTo(x, y, x, y - s); g.fill();
    });
  },
  waiting(t, b) { // small "!" so it reads as asking
    g.fillStyle = WARN; g.font = 'bold 18px Segoe UI, sans-serif'; g.textAlign = 'center';
    g.fillText('!', b.cx + b.rx * 0.8, b.top - 2); g.textAlign = 'start';
  },
  nagging(t, b) { // big orange "!" that bobs, so a promise due reads from across the room
    g.save(); g.shadowColor = NAG; g.shadowBlur = 10;
    g.fillStyle = NAG; g.font = 'bold 26px Segoe UI, sans-serif'; g.textAlign = 'center';
    g.fillText('!', b.cx + b.rx * 0.85, Math.max(26, b.top + 2 - Math.abs(Math.sin(t * 7)) * 4));
    g.restore();
  },
  error(t, b) { // sweat drop
    g.fillStyle = '#9fd8ff';
    const y = b.top + 8 + ((t * 0.6) % 1) * 10;
    g.beginPath(); g.moveTo(b.cx + b.rx * 0.7, y - 8); g.quadraticCurveTo(b.cx + b.rx * 0.7 + 6, y, b.cx + b.rx * 0.7, y + 3);
    g.quadraticCurveTo(b.cx + b.rx * 0.7 - 6, y, b.cx + b.rx * 0.7, y - 8); g.fill();
  },
};

function badge(b) {
  if (pet.count <= 1) return;
  const x = b.cx - b.rx * 0.85, y = b.top + 4;
  g.save(); g.shadowColor = CYAN; g.shadowBlur = 8;
  g.fillStyle = '#071219'; g.strokeStyle = CYAN; g.lineWidth = 1.5;
  g.beginPath(); g.arc(x, y, 10, 0, Math.PI * 2); g.fill(); g.stroke(); g.restore();
  g.fillStyle = CYAN; g.font = 'bold 11px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(pet.count), x, y + 0.5);
  g.textAlign = 'start'; g.textBaseline = 'alphabetic';
}

let last = 0;
function frame(ms) {
  requestAnimationFrame(frame);
  if (ms - last < 1000 / fps(pet.state, ms - movedAt < 2000) - 4) return; // 30 fps active, 15 when calm
  last = ms;
  const t = ms / 1000;
  g.clearRect(0, 0, 200, 200);
  const x = expression({ state: pet.state, mood: pet.mood, reaction: pet.reaction, t, reduced: reduced.matches });
  if (petColor && x.color === CYAN) x.color = petColor; // only the calm body colour; warn/error colours stay
  const b = body(t, x);
  if (x.aura === 'flame') AURA.flame(t, b); // behind the face
  face(t, b, x);
  PROPS[pet.state]?.(t, b);
  if (x.aura && x.aura !== 'flame') AURA[x.aura](t, b);
  badge(b);
}
requestAnimationFrame(frame);

// ---- interaction: only the blob takes clicks; the rest of the window passes them through ----
const onBlob = (e) => hit({ x: e.clientX, y: e.clientY }, blob);
// A nudge's bubble takes clicks too (it opens the companion on Now); other bubbles stay see-through.
const onBubble = (e) => {
  if (!pet.offerAct || !bubbleEl.classList.contains('show')) return false;
  const r = bubbleEl.getBoundingClientRect();
  return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
};
function setInteractive(on) { if (on !== interactive) { interactive = on; ollie.setPetInteractive(on); } }
// A help offer (from main, at most one per 30 min) shows without hover; otherwise the task bubble shows on hover.
function showBubble() {
  bubbleEl.textContent = pet.offer || pet.bubble;
  bubbleEl.classList.toggle('show', !menu.classList.contains('open') && (!!pet.offer || (pet.state === 'nagging' || hover) && !!pet.bubble));
}
function closeMenu() { menu.classList.remove('open'); setInteractive(hover); showBubble(); }

// Drag the slime to move the window; screen coords stay stable while the window moves under the cursor.
let drag = null; // { x, y, moved }
cv.addEventListener('mousedown', (e) => { if (e.button === 0 && onBlob(e) && !menu.classList.contains('open')) drag = { x: e.screenX, y: e.screenY, moved: false }; });
document.addEventListener('mouseup', () => { setTimeout(() => { drag = null; }); }); // after 'click', which checks drag.moved
document.addEventListener('mousemove', (e) => {
  if (drag && e.buttons & 1) {
    const dx = e.screenX - drag.x, dy = e.screenY - drag.y;
    if (drag.moved || Math.abs(dx) + Math.abs(dy) > 3) {
      drag.moved = true; drag.x = e.screenX; drag.y = e.screenY;
      ollie.petMove?.(dx, dy); // the browser mock has no window to move
    }
    return; // keep mouse capture while dragging, even if the cursor slips off the blob
  }
  hover = onBlob(e);
  const ob = onBubble(e);
  setInteractive(hover || ob || menu.classList.contains('open'));
  cv.style.cursor = hover || ob ? 'pointer' : 'default';
  showBubble();
});
document.addEventListener('mouseleave', () => { if (drag) return; hover = false; if (!menu.classList.contains('open')) setInteractive(false); showBubble(); });
// One click toggles the companion; a double-click opens it on Now (its second click is not a second toggle).
cv.addEventListener('click', (e) => {
  if (drag?.moved) return;
  if (menu.classList.contains('open')) closeMenu();
  else if (onBubble(e)) ollie.petAction(pet.offerAct);
  else if (onBlob(e) && e.detail <= 1) ollie.petAction('companion');
});
cv.addEventListener('dblclick', (e) => { if (onBlob(e) && !menu.classList.contains('open')) ollie.petAction('now'); });
cv.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!onBlob(e)) return;
  menu.classList.add('open');
  menu.style.left = `${Math.min(e.clientX, 200 - menu.offsetWidth - 4)}px`;
  menu.style.top = `${Math.min(e.clientY, 200 - menu.offsetHeight - 4)}px`;
  setInteractive(true); showBubble();
  menu.querySelector('button').focus();
});
menu.addEventListener('click', (e) => { const a = e.target.closest('button')?.dataset.a; if (a) { ollie.petAction(a); closeMenu(); } });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return closeMenu();
  // role=menu: arrow keys move between items, wrapping
  const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], items = [...menu.querySelectorAll('button')], i = items.indexOf(document.activeElement);
  if (d && i >= 0) { e.preventDefault(); items[(i + d + items.length) % items.length].focus(); }
});
window.addEventListener('blur', closeMenu);
