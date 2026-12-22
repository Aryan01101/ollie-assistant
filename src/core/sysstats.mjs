// CPU % (since the previous call), RAM in GB, GPU from nvidia-smi (null if missing).
import os from 'node:os';
import { execFile } from 'node:child_process';

const sum = (cpus) => cpus.reduce((a, c) => ({ idle: a.idle + c.times.idle, total: a.total + Object.values(c.times).reduce((x, y) => x + y, 0) }), { idle: 0, total: 0 });
let prev = sum(os.cpus());
const gb = (b) => Math.round((b / 2 ** 30) * 10) / 10;

// Another app is using the GPU: background model work waits. ownMb = VRAM held by Ollie's own Ollama models,
// which stay loaded for hours and would otherwise make Ollie think the GPU is always full.
export const gpuLoaded = (g, ownMb = 0) => !!g && (g.util > 50 || (g.memUsed - ownMb) / g.memTotal > 0.7);

export function sysStats() {
  const cur = sum(os.cpus());
  const cpu = Math.round(100 * (1 - (cur.idle - prev.idle) / Math.max(1, cur.total - prev.total)));
  prev = cur;
  const ram = { used: gb(os.totalmem() - os.freemem()), total: gb(os.totalmem()) };
  return new Promise((resolve) => execFile('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
    { windowsHide: true, timeout: 5000 }, (err, out) => {
      const [util, memUsed, memTotal] = err ? [] : String(out).trim().split(/\r?\n/)[0].split(',').map(Number);
      resolve({ cpu, ram, gpu: Number.isFinite(util) ? { util, memUsed, memTotal } : null });
    }));
}
