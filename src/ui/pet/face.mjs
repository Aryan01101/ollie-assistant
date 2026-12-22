// What the pet looks like right now. Pure (no DOM) so tests can check every combination.
export const CYAN = '#3ee0ff', WARN = '#ffb347', BAD = '#ff5c6c', NAG = '#ff8a3d', GREY = '#7fa6b3';
export const MOUTHS = ['smile', 'grin', 'flat', 'frown', 'o', 'wobble'];
export const AURAS = [null, 'sparkle', 'flame', 'rain'];

// Mood is the idle baseline: [mouth, brow, eye height, squint, glow].
// brow > 0 lifts the inner ends (worried, sad), brow < 0 lowers them (determined).
const MOOD = {
  content: ['smile', 0, 9, 0, 1],
  proud: ['grin', 0.15, 9, 0.2, 1.1],
  fired_up: ['grin', -0.6, 10, 0, 1.3],
  curious: ['o', 0.35, 11, 0, 1],
  worried: ['wobble', 0.7, 10, 0, 0.9],
  disappointed: ['frown', 0.5, 7, 0.3, 0.8],
  sleepy: ['flat', 0, 6, 0.6, 0.7],
};
const URGENT = ['error', 'waiting', 'nagging']; // these keep their own face even during a reaction
const CALM = ['sleeping', 'idle'];

export function expression({ state = 'idle', mood = 'content', reaction = null, t = 0, reduced = false } = {}) {
  const [mouth0, brow0, h0, squint0, glow0] = MOOD[mood] || MOOD.content;
  const motion = reduced ? 0.3 : 1;
  const bounce = (speed, height) => Math.abs(Math.sin(t * speed)) * height;
  const hop = (state === 'waiting' ? bounce(5, 14) : state === 'launching' ? bounce(4, 28)
    : state === 'celebrating' ? bounce(6, 10) : state === 'nagging' ? bounce(7, 16) : 0) * motion;
  const breathe = Math.sin(t * (state === 'sleeping' ? 0.9 : 1.6)) * (state === 'sleeping' ? 0.05 : 0.03) * motion;
  const squash = hop ? Math.max(0, 1 - hop / 6) * 0.08 : 0; // squish on landing
  let x = {
    color: state === 'waiting' ? WARN : state === 'error' ? BAD : state === 'nagging' ? NAG : CYAN,
    glow: (state === 'rendering' ? 1.6 : state === 'sleeping' ? 0.55 : 1) * glow0,
    sx: (state === 'error' ? 1.14 : 1) + squash,
    sy: (state === 'error' ? 0.78 : 1) + breathe - squash,
    hop,
    eyes: { h: h0, squint: squint0, brow: brow0 },
    mouth: mouth0,
    aura: null,
  };
  // State faces beat the mood baseline.
  if (state === 'error') x = { ...x, mouth: 'frown', eyes: { h: 6, squint: 0, brow: 0.8 } };
  else if (state === 'waiting' || state === 'looking') x = { ...x, mouth: 'o', eyes: { ...x.eyes, h: 11, squint: 0 } };
  else if (state === 'nagging') x = { ...x, mouth: 'o', eyes: { h: 11, squint: 0, brow: -0.5 } };
  else if (state === 'sleeping') x = { ...x, mouth: 'flat', eyes: { ...x.eyes, squint: 1 } };
  else if (state === 'celebrating') x = { ...x, mouth: 'grin', eyes: { ...x.eyes, squint: 1, brow: 0 } };
  if (URGENT.includes(state)) return x;
  // A reaction overrides for its few seconds.
  if (reaction === 'proud') return { ...x, mouth: 'grin', aura: 'sparkle', glow: x.glow * 1.3, sx: x.sx * 1.04, sy: x.sy * 1.06, eyes: { h: 9, squint: 0.5, brow: -0.1 } };
  if (reaction === 'disappointed') return { ...x, color: GREY, mouth: 'frown', aura: 'rain', glow: x.glow * 0.6, sx: x.sx * 1.06, sy: x.sy * 0.9, eyes: { h: 7, squint: 0.3, brow: 0.7 } };
  if (reaction === 'fired_up') {
    const wobble = Math.sin(t * 18) * 0.04 * motion;
    return { ...x, mouth: 'grin', aura: 'flame', glow: Math.max(x.glow, 1) * 1.8, sx: x.sx + wobble, sy: x.sy - wobble, eyes: { h: 10, squint: 0, brow: -0.7 } };
  }
  return x;
}

// Pupil offset towards the cursor, never more than maxR px.
export function lookAt(cursor, eye, maxR = 4) {
  if (!cursor || !eye) return { x: 0, y: 0 };
  const dx = cursor.x - eye.x, dy = cursor.y - eye.y, d = Math.hypot(dx, dy);
  if (!(d > maxR)) return d > 0 ? { x: dx, y: dy } : { x: 0, y: 0 };
  return { x: (dx / d) * maxR, y: (dy / d) * maxR };
}

// Hit test: only the blob takes clicks; the rest of the window passes them through.
export const onBlob = ({ x, y }, b) => ((x - b.cx) / (b.rx * 1.05)) ** 2 + ((y - b.cy) / b.ry) ** 2 <= 1;

// Calm and still: half the frames, to keep the GPU free for other apps.
export const fps = (state, moving = false) => (CALM.includes(state) && !moving ? 15 : 30);
