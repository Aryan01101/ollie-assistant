// Recent Claude Code sessions from ~/.claude/projects/<dir>/<id>.jsonl, newest first.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { PROJECTS_ROOT } from './watch.mjs';

const MAX_BYTES = 20 * 1024 * 1024; // a bigger transcript is skipped, never read into memory

export function listSessions(filter = '', limit = 10, root = PROJECTS_ROOT) {
  const files = [];
  let dirs; try { dirs = readdirSync(root); } catch { return []; } // no Claude Code sessions on this PC yet
  for (const d of dirs) {
    let names; try { names = readdirSync(`${root}/${d}`); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const st = statSync(`${root}/${d}/${n}`);
      if (st.size <= MAX_BYTES) files.push({ p: `${root}/${d}/${n}`, id: n.slice(0, -6), t: st.mtimeMs });
    }
  }
  files.sort((a, b) => b.t - a.t);
  const out = [];
  for (const f of files) {
    if (out.length >= limit) break;
    const txt = readFileSync(f.p, 'utf8');
    const cwd = (txt.match(/"cwd":"((?:[^"\\]|\\.)*)"/) || [])[1]?.replace(/\\\\/g, '\\');
    if (!cwd) continue;
    const titles = [...txt.matchAll(/"(?:customTitle|aiTitle)":"((?:[^"\\]|\\.)*)"/g)];
    const first = (txt.match(/"type":"user","message":\{"role":"user","content":"((?:[^"\\]|\\.)*)"/) || [])[1];
    const title = (titles.at(-1)?.[1] || first || '(untitled)').slice(0, 80);
    if (filter && !`${title} ${cwd}`.toLowerCase().includes(filter)) continue;
    out.push({ id: f.id, cwd, title, when: new Date(f.t).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) });
  }
  return out;
}
