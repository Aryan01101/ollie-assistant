// "Ollie updated · Reload": the first build stamp seen is the one this page runs; a different one later means the PC
// now serves newer files. getVersion() resolves to /version's JSON; a failed check (offline, PC asleep) says nothing.
export function versionWatch(getVersion, onUpdate) {
  let seen = null;
  return async () => {
    let v;
    try { v = (await getVersion())?.version; } catch { return; }
    if (typeof v !== 'string' || !v) return;
    if (seen === null) seen = v;
    else if (v !== seen) onUpdate(v);
  };
}
