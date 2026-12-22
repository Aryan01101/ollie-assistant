import test from 'node:test';
import assert from 'node:assert/strict';
import { MOODS, REACTIONS } from './petstate.mjs';
import { expression, lookAt, onBlob, fps, MOUTHS, AURAS } from '../ui/pet/face.mjs';
import { journalRows } from '../ui/dashboard/pages.mjs';

const STATES = ['idle', 'sleeping', 'error', 'waiting', 'nagging', 'looking', 'launching', 'celebrating', 'rendering', 'coding', 'researching', 'thinking'];
const valid = (x) => {
  assert.match(x.color, /^#[0-9a-f]{6}$/i);
  for (const k of ['glow', 'sx', 'sy', 'hop']) assert.ok(Number.isFinite(x[k]), k);
  for (const k of ['h', 'squint', 'brow']) assert.ok(Number.isFinite(x.eyes[k]), k);
  assert.ok(MOUTHS.includes(x.mouth), x.mouth);
  assert.ok(AURAS.includes(x.aura), String(x.aura));
};

test('every state x mood x reaction gives a valid expression, also with junk input', () => {
  for (const state of STATES) for (const mood of [...MOODS, 'bogus']) for (const reaction of [null, ...REACTIONS, 'bogus']) for (const t of [0, 1.3, 77])
    valid(expression({ state, mood, reaction, t }));
  valid(expression({}));
});

test('reactions: proud grins with sparkle, disappointed frowns in the rain, fired_up burns', () => {
  const p = expression({ state: 'idle', reaction: 'proud' });
  assert.equal(p.mouth, 'grin'); assert.equal(p.aura, 'sparkle'); assert.ok(p.sy > 1);
  const d = expression({ state: 'idle', reaction: 'disappointed' });
  assert.equal(d.mouth, 'frown'); assert.equal(d.aura, 'rain'); assert.ok(d.sy < 1);
  const f = expression({ state: 'idle', reaction: 'fired_up' });
  assert.equal(f.aura, 'flame'); assert.ok(f.glow > expression({ state: 'idle' }).glow);
  // a reaction beats the mood baseline
  assert.equal(expression({ state: 'idle', mood: 'disappointed', reaction: 'proud' }).mouth, 'grin');
});

test('nagging is orange and bounces; reduced motion damps the bounce', () => {
  const n = expression({ state: 'nagging', t: 0.2 });
  assert.notEqual(n.color.toLowerCase(), expression({ state: 'idle' }).color.toLowerCase());
  assert.ok(n.hop > 0);
  const r = expression({ state: 'nagging', t: 0.2, reduced: true });
  assert.ok(Math.abs(r.hop - n.hop * 0.3) < 1e-9);
});

test('lookAt: clamped to maxR, zero without a cursor', () => {
  assert.deepEqual(lookAt(null, { x: 80, y: 120 }), { x: 0, y: 0 });
  assert.deepEqual(lookAt(undefined, { x: 80, y: 120 }), { x: 0, y: 0 });
  const far = lookAt({ x: 5000, y: -3000 }, { x: 80, y: 120 });
  assert.ok(Math.hypot(far.x, far.y) <= 4 + 1e-9);
  assert.ok(far.x > 0 && far.y < 0);
  assert.ok(Math.hypot(...Object.values(lookAt({ x: 0, y: 0 }, { x: 80, y: 120 }, 6))) <= 6 + 1e-9);
  assert.deepEqual(lookAt({ x: 81, y: 120 }, { x: 80, y: 120 }), { x: 1, y: 0 });
});

test('invariant: the pet never blocks clicks outside the blob or at the window corners', () => {
  const blobs = [{ cx: 100, cy: 141, rx: 50, ry: 50 }, { cx: 100, cy: 100, rx: 60, ry: 42 }, { cx: 100, cy: 120, rx: 57, ry: 55 }];
  for (const b of blobs) {
    for (const [x, y] of [[0, 0], [199, 0], [0, 199], [199, 199], [200, 200]]) assert.equal(onBlob({ x, y }, b), false, `${x},${y}`);
    assert.equal(onBlob({ x: b.cx, y: b.cy }, b), true);
    assert.equal(onBlob({ x: b.cx + b.rx * 1.2, y: b.cy }, b), false);
    assert.equal(onBlob({ x: b.cx, y: b.cy - b.ry - 1 }, b), false);
  }
  assert.equal(onBlob({ x: 100, y: 100 }, { cx: 100, cy: 100, rx: 0, ry: 0 }), false);
});

test('fps: 30 when active, 15 when calm and the cursor is still', () => {
  assert.equal(fps('sleeping'), 15);
  assert.equal(fps('idle'), 15);
  assert.equal(fps('idle', true), 30);
  assert.equal(fps('coding'), 30);
  assert.equal(fps('nagging'), 30);
});

test('journalRows escapes model text and pins unknown kinds', () => {
  const html = journalRows([
    { at: 1, kind: 'thought', text: '<script>alert(1)</script>' },
    { at: 2, kind: 'refused" onclick="x', text: 'ok', action: { name: '<img src=x>', args: {} }, result: '<b>r</b>' },
    { at: 3, kind: 'refused', text: 'wanted to send mail' },
  ]);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&#60;script&#62;'));
  assert.ok(!html.includes('<img') && !html.includes('<b>r'));
  assert.ok(!html.includes('onclick="x'));
  assert.ok(html.includes('class="entry warn"')); // refused shows amber in the hub journal
  assert.equal(journalRows([]), '');
  assert.equal(journalRows(), '');
});
