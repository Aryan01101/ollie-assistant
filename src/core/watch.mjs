// Claude Code session watch: read what the last turn of a transcript did, and decide whether it is worth a report.
import { openSync, readSync, fstatSync, closeSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

import { clean } from './triage.mjs';

export const PROJECTS_ROOT = join(homedir(), '.claude', 'projects');

const textOf = (content) => (Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '');

const userText = (o) => { const c = o.message?.content; return typeof c === 'string' ? c : textOf(c); };
const isToolResult = (o) => Array.isArray(o.message?.content) && o.message.content.some((b) => b?.type === 'tool_result');

// Any main-chain user line that can wake a turn: typed prompt, task-notification, peer message, cron, queued input.
// Not a tool result, compact summary or slash-command echo (those run between turns).
function startsTurn(o) {
  if (o?.type !== 'user' || o.isSidechain || o.isCompactSummary || isToolResult(o)) return false;
  const t = userText(o);
  return !!t.trim() && !/^<(?:local-)?command-/.test(t);
}

// A prompt the user typed, not a wake-up, hook/skill injection or interrupt marker.
function promptText(o) {
  if (!startsTurn(o) || o.isMeta) return null;
  const t = userText(o);
  return t.startsWith('<') || t.startsWith('[Request interrupted') ? null : t;
}

// Written once a turn ends (after the Stop hook runs, so never for the turn being reported).
const endsTurn = (o) => (o.type === 'system' && (o.subtype === 'turn_duration' || o.subtype === 'compact_boundary'))
  || (o.type === 'assistant' && !o.isSidechain && o.message?.stop_reason === 'end_turn');

// Lines from the end of the file, reading more until the last prompt is in view (transcripts can be hundreds of MB).
function* tailLines(fd, size) {
  for (let chunk = 1 << 20; ; chunk *= 4) {
    const len = Math.min(chunk, size);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    if (len < size) lines.shift(); // partial first line
    yield lines;
    if (len === size) return;
  }
}

export function readTurn(transcriptPath, { root = PROJECTS_ROOT } = {}) {
  // The path comes from a local HTTP call: only ever read Claude Code's own transcripts.
  const real = realpathSync(transcriptPath);
  if (!real.toLowerCase().startsWith(realpathSync(root).toLowerCase() + sep) || !real.endsWith('.jsonl')) throw new Error('transcript outside ~/.claude/projects');
  const fd = openSync(real, 'r');
  try {
    let turn = null;
    for (const lines of tailLines(fd, fstatSync(fd).size)) {
      // prompt: the typed prompt if this turn has one, else '' (woken by a monitor, peer or cron).
      turn = { prompt: '', finalText: '', startedAt: null, endedAt: null, title: null };
      let i = lines.length - 1;
      for (; i >= 0; i--) {
        let o; try { o = JSON.parse(lines[i]); } catch { continue; }
        if (!turn.title) turn.title = o.customTitle ?? o.aiTitle ?? (o.type === 'summary' ? o.summary : null) ?? null;
        // The earliest wake-up after the previous turn ended is this turn's start.
        if (turn.startedAt && endsTurn(o)) break;
        if (o.type === 'assistant' && !o.isSidechain) {
          turn.endedAt ??= Date.parse(o.timestamp) || null;
          if (!turn.finalText) turn.finalText = textOf(o.message?.content);
        }
        if (startsTurn(o)) {
          turn.startedAt = Date.parse(o.timestamp) || turn.startedAt;
          const p = promptText(o);
          if (p !== null) turn.prompt = p;
        }
      }
      if (i >= 0) break; // found the previous turn's end
    }
    return turn?.startedAt ? turn : null; // null: no turn start anywhere
  } finally { closeSync(fd); }
}

// Transcript-derived text that leaves the PC: one line, no links, and never something that reads like an Ollie command
// (a forged transcript could otherwise tell the user to "reply pc allow 3").
export { outLine } from './triage.mjs';

// perHour caps all sessions together: /event can be reached by anything holding the token, so a flood stays small.
export function createWatcher({ minMs = 180000, perSessionMs = 600000, perHour = 6, now = Date.now } = {}) {
  const lastSent = new Map();
  let sent = [];
  return {
    shouldReport(sessionId, turn) {
      if (!turn?.startedAt || !turn.endedAt || turn.endedAt - turn.startedAt < minMs) return false;
      const t = now();
      if (t - (lastSent.get(sessionId) ?? -Infinity) < perSessionMs) return false;
      sent = sent.filter((x) => t - x < 3600_000);
      if (sent.length >= perHour) return false;
      sent.push(t);
      lastSent.set(sessionId, t);
      return true;
    },
  };
}
