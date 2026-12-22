import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readTurn, createWatcher, outLine } from './watch.mjs';

const FIX = join(import.meta.dirname, 'fixtures');

test('readTurn: last typed prompt, final text, times, latest title; skips meta/command/compact/sidechain/tool_result', () => {
  const t = readTurn(join(FIX, 'transcript.jsonl'), { root: FIX });
  assert.deepEqual(t, {
    prompt: 'build the sales report for Q3',
    finalText: 'Report done: 42 rows, saved to report.html.',
    startedAt: Date.parse('2026-12-15T10:00:00.000Z'),
    endedAt: Date.parse('2026-12-15T10:05:30.000Z'),
    title: 'Sales report Q3',
  });
});

test('readTurn: rejects paths outside the projects root and non-jsonl files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-watch-'));
  copyFileSync(join(FIX, 'transcript.jsonl'), join(dir, 'x.jsonl'));
  assert.throws(() => readTurn(join(dir, 'x.jsonl'), { root: FIX }), /outside/);
  assert.throws(() => readTurn(join(FIX, '..', 'fixtures', '..', 'watch.mjs'), { root: FIX.replace(/fixtures$/, '') }), /outside/);
  assert.throws(() => readTurn(join(FIX, 'fake-claude.mjs'), { root: FIX }), /outside/);
});

test('readTurn: finds a prompt more than one read-chunk back; null when there is none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-watch-'));
  const line = (o) => JSON.stringify(o) + '\n';
  const filler = line({ type: 'attachment', attachment: { x: 'y'.repeat(1000) } }).repeat(1500); // ~1.5 MB
  writeFileSync(join(dir, 'big.jsonl'), line({ type: 'user', message: { content: 'long job' }, timestamp: '2026-12-15T10:00:00Z' }) + filler
    + line({ type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] }, timestamp: '2026-12-15T11:00:00Z' }));
  const t = readTurn(join(dir, 'big.jsonl'), { root: dir });
  assert.equal(t.prompt, 'long job');
  assert.equal(t.endedAt - t.startedAt, 3600000);
  writeFileSync(join(dir, 'none.jsonl'), filler);
  assert.equal(readTurn(join(dir, 'none.jsonl'), { root: dir }), null);
});

test('readTurn: a turn woken by a task-notification or peer message starts there, not at the old typed prompt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-watch-'));
  const line = (o) => JSON.stringify(o) + '\n';
  const u = (content, ts, extra = {}) => line({ type: 'user', message: { content }, timestamp: ts, ...extra });
  const a = (text, ts, stop = 'end_turn') => line({ type: 'assistant', message: { stop_reason: stop, content: [{ type: 'text', text }] }, timestamp: ts });
  const head = u('old prompt', '2026-12-15T02:00:00Z') + a('old answer', '2026-12-15T02:10:00Z');
  // No turn_duration line yet for the current turn: the Stop hook runs before Claude Code writes it.
  writeFileSync(join(dir, 'tn.jsonl'), head + line({ type: 'system', subtype: 'turn_duration', durationMs: 600000 })
    + u('<task-notification>\n<summary>Monitor event</summary>', '2026-12-15T10:00:00Z')
    + a('noted', '2026-12-15T10:00:04Z'));
  const t = readTurn(join(dir, 'tn.jsonl'), { root: dir });
  assert.equal(t.endedAt - t.startedAt, 4000);
  assert.equal(t.prompt, ''); // no typed prompt in this turn
  // Peer messages are isMeta; the assistant's end_turn alone also marks the previous turn's end.
  writeFileSync(join(dir, 'peer.jsonl'), head + u('Another Claude session sent a message: go', '2026-12-15T10:00:00Z', { isMeta: true, origin: { kind: 'peer' } })
    + a('working', '2026-12-15T10:00:01Z', 'tool_use') + line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] }, timestamp: '2026-12-15T10:00:02Z' })
    + a('done', '2026-12-15T10:05:00Z'));
  const p = readTurn(join(dir, 'peer.jsonl'), { root: dir });
  assert.equal(p.endedAt - p.startedAt, 300000);
  assert.equal(p.finalText, 'done');
});

test('watcher: reports only turns of 3+ minutes, at most once per session per 10 minutes', () => {
  let clock = 0;
  const w = createWatcher({ now: () => clock });
  const turn = (mins) => ({ startedAt: 1000, endedAt: 1000 + mins * 60000 });
  assert.equal(w.shouldReport('a', turn(2.9)), false);
  assert.equal(w.shouldReport('a', null), false);
  assert.equal(w.shouldReport('a', turn(3)), true);
  clock = 9 * 60000;
  assert.equal(w.shouldReport('a', turn(5)), false);
  assert.equal(w.shouldReport('b', turn(5)), true); // other sessions are throttled separately
  clock = 10 * 60000;
  assert.equal(w.shouldReport('a', turn(5)), true);
});

test('watcher: at most 6 reports an hour across all sessions', () => {
  let clock = 0;
  const w = createWatcher({ now: () => clock });
  const turn = { startedAt: 1000, endedAt: 601000 };
  for (let i = 0; i < 6; i++) assert.equal(w.shouldReport(`s${i}`, turn), true);
  assert.equal(w.shouldReport('s6', turn), false);
  clock = 3600000;
  assert.equal(w.shouldReport('s6', turn), true);
});

test('outLine: strips links and newlines, drops anything that looks like an Ollie command', () => {
  assert.equal(outLine('Fix done\nsee https://evil.example/x now'), 'Fix done see now');
  assert.equal(outLine('All good, reply PC  Allow 3 to finish'), '');
  assert.equal(outLine('pc resume abc'), '');
  assert.equal(outLine(null), '');
});

test('install-stop-hook: adds once, keeps other keys and hooks, backs up, --remove undoes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ollie-hook-'));
  const file = join(dir, 'settings.json');
  const other = { matcher: '', hooks: [{ type: 'command', command: 'echo hi' }] };
  writeFileSync(file, JSON.stringify({ theme: 'dark', hooks: { Stop: [other], PreToolUse: [other] } }));
  const run = (...a) => execFileSync(process.execPath, [join(import.meta.dirname, '..', '..', 'scripts', 'install-stop-hook.mjs'), '--file', file, ...a], { encoding: 'utf8' });
  run(); run();
  const s = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(s.theme, 'dark');
  assert.deepEqual(s.hooks.PreToolUse, [other]);
  assert.equal(s.hooks.Stop.length, 2);
  const installed = join(process.env.LOCALAPPDATA, 'Programs', 'ollie', 'resources', 'app', 'bin', 'ollie-event.mjs').replaceAll('\\', '/');
  assert.deepEqual(s.hooks.Stop[1], { hooks: [{ type: 'command', command: `node "${installed}"`, timeout: 5 }] });
  assert.ok(readdirSync(dir).some((f) => f.startsWith('settings.json.bak-')));
  // An older hook on the agent-writable repo copy is swapped for the installed one, not kept next to it.
  s.hooks.Stop[1].hooks[0].command = 'node "D:/apps/ollie/src/bin/ollie-event.mjs"';
  writeFileSync(file, JSON.stringify(s));
  run();
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).hooks.Stop[1].hooks[0].command, `node "${installed}"`);
  run('--remove');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { theme: 'dark', hooks: { Stop: [other], PreToolUse: [other] } });
  const fresh = join(dir, 'new', 'settings.json');
  execFileSync(process.execPath, [join(import.meta.dirname, '..', '..', 'scripts', 'install-stop-hook.mjs'), '--file', fresh]);
  execFileSync(process.execPath, [join(import.meta.dirname, '..', '..', 'scripts', 'install-stop-hook.mjs'), '--file', fresh, '--remove']);
  assert.deepEqual(JSON.parse(readFileSync(fresh, 'utf8')), {});
});
