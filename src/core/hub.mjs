// Read-only facts for the hub that no stream reports. Pure apart from listing the kept-installers folder.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function hubFacts({ version, hookOk, hotkey, paused, wa, alarms = [], glances = [], installersDir, now = Date.now() }) {
  let installers = [];
  try {
    installers = readdirSync(installersDir).filter((f) => /\.exe$/i.test(f))
      .map((name) => ({ name, at: statSync(join(installersDir, name)).mtimeMs })).sort((a, b) => b.at - a.at).slice(0, 10);
  } catch { /* no installers kept yet */ }
  return {
    version, hookOk: !!hookOk, hotkey, paused: !!paused,
    whatsapp: { present: !!wa, connected: !!wa?.isConnected?.() },
    alarms: alarms.filter((a) => !a.fired && Date.parse(a.at) >= now - 60000).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 20),
    glances: glances.slice(-5),
    installers,
  };
}
