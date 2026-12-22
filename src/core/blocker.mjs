// PROTECTED CORE: game/app blocking. Work tools and system processes are hard-coded here,
// not settings, so no setting can unblock them. Never elevates: plain taskkill as the user only.
import { execFile } from 'node:child_process';

export const WORK_TOOLS = Object.freeze(['WINWORD.EXE', 'EXCEL.EXE', 'POWERPNT.EXE',
  'OUTLOOK.EXE', 'ONENOTE.EXE', 'ms-teams.exe', 'Teams.exe', 'Code.exe', 'devenv.exe', 'idea64.exe', 'pycharm64.exe',
  'WindowsTerminal.exe', 'chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'Ollie.exe', 'claude.exe', 'node.exe',
  'electron.exe', 'ollama.exe', 'python.exe', 'pythonw.exe']);
export const SYSTEM = Object.freeze(['System', 'Idle', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'svchost',
  'explorer', 'dwm', 'fontdrvhost', 'sihost', 'ctfmon', 'RuntimeBroker', 'SearchHost', 'StartMenuExperienceHost',
  'ShellExperienceHost', 'taskhostw', 'spoolsv', 'MsMpEng', 'SecurityHealthService', 'audiodg', 'conhost', 'dllhost']);

const base = (n) => String(n ?? '').toLowerCase().replace(/\.exe$/, '');
const NEVER = new Set([...WORK_TOOLS, ...SYSTEM].map(base));
const slashes = (s) => String(s ?? '').toLowerCase().replace(/\//g, '\\');

// procs: [{ pid, name, path }]. Returns the ones to kill.
export function pickKills(procs, { blockList = [], selfPids = [] } = {}) {
  const names = new Set(), frags = [];
  for (const b of blockList) {
    if (!/[\\/]/.test(b)) names.add(base(b));
    // A bare drive or root would match every program; a fragment must name a folder.
    else if (slashes(b).replace(/^[a-z]:/, '').replace(/\\/g, '').length >= 4) frags.push(slashes(b));
  }
  return procs.filter(({ pid, name, path }) => {
    const n = base(name);
    if (!Number.isInteger(pid) || pid <= 4 || selfPids.includes(pid) || !n || NEVER.has(n)) return false;
    return names.has(n) || frags.some((f) => slashes(path).includes(f));
  });
}

const run = (exec, file, args) => new Promise((res) => exec(file, args, { windowsHide: true, timeout: 15000 }, (err, out) => res(err ? null : String(out))));

export async function listProcesses({ exec = execFile } = {}) {
  const out = await run(exec, 'powershell', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process | Select ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress']);
  try {
    return [JSON.parse(out)].flat().map((p) => ({ pid: p.ProcessId, name: p.Name ?? '', path: p.ExecutablePath ?? '' }));
  } catch { return []; }
}

// false on refusal or failure (e.g. access denied on an elevated game: logged by the caller and skipped).
export async function kill(pid, { exec = execFile } = {}) {
  if (!Number.isInteger(pid) || pid <= 4) return false;
  return (await run(exec, 'taskkill', ['/pid', String(pid), '/T', '/F'])) !== null;
}
