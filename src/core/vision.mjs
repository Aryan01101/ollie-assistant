// Ambient screen glances: a local vision model describes the screen in one line. Nothing leaves the PC, no image is kept.
import { execFile } from 'node:child_process';

export function createVision({ capture, foregroundTitle, describe, isPaused, blockApps, onGlance = () => {}, intervalMs = 120000 }) {
  const lines = [];
  let timer = null;

  async function glance() {
    if (isPaused()) return;
    const title = String((await foregroundTitle().catch(() => '')) ?? '').toLowerCase();
    const block = typeof blockApps === 'function' ? blockApps() : blockApps; // settings can change at runtime
    if (block.some((b) => b && title.includes(b.toLowerCase()))) return;
    try {
      const img = await capture();
      if (!img) return;
      const line = String(await describe(img)).trim();
      if (!line) return;
      lines.push(line);
      if (lines.length > 20) lines.shift();
      onGlance(line);
    } catch { /* model missing, cold or busy: skip this glance */ }
  }

  return {
    glance,
    start() { timer ??= setInterval(() => glance().catch(() => {}), intervalMs); },
    stop() { clearInterval(timer); timer = null; },
    last: () => [...lines],
  };
}

// shortcut: Add-Type compiles a tiny C# class per call (~0.5 s CPU); fine every 2 min, use a native addon if glances get faster.
const FG_PS = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class FG{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);}';$s=New-Object Text.StringBuilder 512;[void][FG]::GetWindowText([FG]::GetForegroundWindow(),$s,512);$s.ToString()`;

// Full screen (a game, a video, a slideshow) per Windows' own "do not disturb" signal: SHQueryUserNotificationState
// 2 busy, 3 Direct3D full screen, 4 presentation mode. Same one-shot PowerShell as foregroundTitle; nudges are rare.
const FS_PS = `Add-Type 'using System;using System.Runtime.InteropServices;public class QN{[DllImport("shell32.dll")]public static extern int SHQueryUserNotificationState(out int s);}';$s=0;[void][QN]::SHQueryUserNotificationState([ref]$s);$s`;
export function fullScreenBusy() {
  return new Promise((resolve, reject) => execFile('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(FS_PS, 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 15000 }, (err, out) => (err ? reject(err) : resolve([2, 3, 4].includes(Number(out.trim()))))));
}

// skipPid: the title of the first visible, titled window down the z-order from the foreground that this process doesn't own
// (the quick bar is foreground by the time PowerShell runs, so this finds the window the owner was in).
// shortcut: another app's always-on-top window can sit above it and win; check DWM cloaking if that shows up.
const FG_SKIP_PS = (pid) => `[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class FB{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern IntPtr GetWindow(IntPtr h,uint c);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);public static string T(uint skip){var s=new StringBuilder(512);var h=GetForegroundWindow();for(int i=0;i<400&&h!=IntPtr.Zero;i++,h=GetWindow(h,2)){uint p;GetWindowThreadProcessId(h,out p);if(p==skip||!IsWindowVisible(h))continue;s.Clear();if(GetWindowText(h,s,512)>0)return s.ToString();}return "";}}';[FB]::T(${Number(pid) >>> 0})`;

// Same walk as FG_SKIP_PS, for Look: the window's handle, its bounds in physical pixels (DPI-aware) and its app's process name.
const FG_WIN_PS = (pid) => `[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class FW{public struct R{public int L,T,Rt,B;}[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern IntPtr GetWindow(IntPtr h,uint c);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out R r);[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);public static object[] F(uint skip){SetProcessDPIAware();var s=new StringBuilder(512);var h=GetForegroundWindow();for(int i=0;i<400&&h!=IntPtr.Zero;i++,h=GetWindow(h,2)){uint p;GetWindowThreadProcessId(h,out p);if(p==skip||!IsWindowVisible(h))continue;s.Clear();if(GetWindowText(h,s,512)>0){R r;GetWindowRect(h,out r);return new object[]{h.ToInt64(),r.L,r.T,r.Rt-r.L,r.B-r.T,(int)p,s.ToString()};}}return null;}}';$a=[FW]::F(${Number(pid) >>> 0});if($a){$n='';try{$n=(Get-Process -Id $a[5]).ProcessName}catch{};@{hwnd=$a[0];x=$a[1];y=$a[2];width=$a[3];height=$a[4];app=$n;title=$a[6]}|ConvertTo-Json -Compress}`;
export function foregroundWindow({ skipPid = 0 } = {}) {
  return new Promise((resolve, reject) => execFile('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(FG_WIN_PS(skipPid), 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 15000 }, (err, out) => { if (err) return reject(err); try { resolve(out.trim() ? JSON.parse(out) : null); } catch (e) { reject(e); } }));
}

export function foregroundTitle({ skipPid = 0 } = {}) {
  return new Promise((resolve, reject) => execFile('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(skipPid ? FG_SKIP_PS(skipPid) : FG_PS, 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 15000 }, (err, out) => (err ? reject(err) : resolve(out.trim()))));
}
