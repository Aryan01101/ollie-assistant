// Ctrl+Space bar search: calc, alarm, apps (Start Menu + Get-StartApps), files (Windows Search index), mission.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { parseAlarm } from './alarms.mjs';
import { calcOf } from './router.mjs';

const run = promisify(execFile);

// -EncodedCommand sidesteps all command-line quoting; UTF-8 output keeps non-ASCII names intact.
async function ps(script) {
  const full = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 15000, maxBuffer: 16 << 20 });
  const t = stdout.trim();
  return t ? [JSON.parse(t)].flat() : [];
}

const START_MENUS = [
  join(process.env.APPDATA || '', 'Microsoft\\Windows\\Start Menu\\Programs'),
  join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'),
];

let appsCache = null, appsAt = 0;

export async function listApps() {
  if (appsCache && Date.now() - appsAt < 600000) return appsCache;
  const seen = new Map();
  for (const dir of START_MENUS) {
    let files = [];
    try { files = readdirSync(dir, { recursive: true }); } catch { continue; }
    for (const f of files) {
      if (!/\.lnk$/i.test(f)) continue;
      const name = basename(f, '.lnk').replace(/\.lnk$/i, '');
      if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), { name, path: join(dir, f) });
    }
  }
  try {
    for (const a of await ps('Get-StartApps | ConvertTo-Json -Compress')) {
      if (a?.Name && !seen.has(a.Name.toLowerCase())) seen.set(a.Name.toLowerCase(), { name: a.Name, aumid: a.AppID });
    }
  } catch { /* Start Menu shortcuts alone are still useful */ }
  appsCache = [...seen.values()];
  appsAt = Date.now();
  return appsCache;
}

// Only letters, digits, space, dot, underscore, hyphen survive: nothing can close the SQL or PowerShell string.
export const sanitizeQuery = (q) => String(q ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();

export async function searchFiles(q, limit = 8) {
  const s = sanitizeQuery(q);
  if (!s) return [];
  const n = Math.max(1, Math.min(50, Math.floor(limit) || 8));
  const sql = `SELECT TOP ${n} System.ItemPathDisplay, System.ItemType FROM SystemIndex WHERE System.FileName LIKE '%${s}%'`;
  const rows = await ps(`$c=New-Object -ComObject ADODB.Connection;$r=New-Object -ComObject ADODB.Recordset;`
    + `$c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';");$r.Open("${sql}",$c);`
    + `$o=@();while(-not $r.EOF){$o+=[pscustomobject]@{p=$r.Fields.Item('System.ItemPathDisplay').Value;t=$r.Fields.Item('System.ItemType').Value};$r.MoveNext()};`
    + `$r.Close();$c.Close();ConvertTo-Json -InputObject $o -Compress`);
  return rows.filter((r) => r?.p).map((r) => ({ name: basename(r.p), path: r.p, kind: r.t === 'Directory' ? 'folder' : 'file' }));
}

function rankApps(apps, q) {
  const l = q.toLowerCase();
  const score = (name) => {
    const n = name.toLowerCase();
    if (n.startsWith(l)) return 0;
    if (n.split(/[\s._-]+/).some((w) => w.startsWith(l))) return 1;
    return n.includes(l) ? 2 : -1;
  };
  return apps.map((a) => ({ a, s: score(a.name) })).filter((x) => x.s >= 0)
    .sort((x, y) => x.s - y.s || x.a.name.localeCompare(y.a.name)).slice(0, 5).map((x) => x.a);
}

export async function search(q, { now = new Date(), apps = listApps, files = searchFiles } = {}) {
  const text = String(q ?? '').trim();
  const out = [];
  const value = calcOf(text);
  if (value !== null) out.push({ kind: 'calc', title: String(value), subtitle: text, payload: { value } });
  const alarm = parseAlarm(text, now);
  if (alarm) out.push({ kind: 'alarm', title: `${alarm.label} at ${alarm.at.toLocaleString()}`, subtitle: 'Set alarm', payload: alarm });
  if (text) {
    const [appList, fileList] = await Promise.all([apps().catch(() => []), files(text).catch(() => [])]);
    for (const a of rankApps(appList, text)) out.push({ kind: 'app', title: a.name, subtitle: a.path || a.aumid, payload: a });
    for (const f of fileList) out.push({ kind: f.kind, title: f.name, subtitle: f.path, payload: f });
  }
  out.push({ kind: 'mission', title: `Ask Ollie: ${text}`, subtitle: 'Hand off as a mission', payload: { text } });
  return out;
}
