// Plugins: each folder <dir>/<name>/index.mjs exports { name, description, commands?, onStart?(api) } (default or named).
// Bundled ones are in src/plugins, the user's in <config dir>/plugins. Plugins are trusted code that runs inside Ollie's
// main process: install only ones you have read. The api they get is narrow on purpose: say, notify, log, registerCommand.
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const NAME = /^[a-z0-9][\w-]{0,40}$/;
const VERB = /^[a-z][\w-]{0,30}$/;
// The built-in verbs always win (commands.mjs runs plugins after them); these are refused up front so help stays honest.
const RESERVED = new Set(['help', 'status', 'stop', 'allow', 'deny', 'new', 'sessions', 'resume', 'mail', 'draft', 'more']);

// dirs: folders that hold plugin folders, in priority order (the first plugin with a name wins).
// base: { say(text), notify(text), log(msg) }; settings: the config object (a plugin reads only config[name]).
export async function loadPlugins({ dirs = [], disabled = [], base, settings = {}, importer = (f) => import(pathToFileURL(f).href) }) {
  const list = [], verbs = new Map();
  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, ent.name, 'index.mjs');
      if (!ent.isDirectory() || !existsSync(file)) continue;
      const row = { name: ent.name, description: '', dir: join(dir, ent.name), commands: [], error: '' };
      if (!NAME.test(ent.name)) { row.error = 'bad folder name'; list.push(row); continue; }
      if (list.some((p) => p.name === ent.name)) continue; // first one wins
      list.push(row);
      if (disabled.includes(ent.name)) { row.error = 'disabled'; continue; }
      try {
        const mod = await importer(file);
        const p = mod.default ?? mod;
        row.description = String(p.description ?? '').slice(0, 200);
        const api = {
          name: ent.name,
          config: structuredClone(settings[ent.name] ?? {}),
          say: (text) => base.say(String(text)),
          notify: (text) => base.notify(String(text)),
          log: (msg) => base.log(`plugin ${ent.name}: ${String(msg).slice(0, 500)}`),
          registerCommand(verb, run, help = '') {
            const v = String(verb).toLowerCase();
            if (!VERB.test(v) || RESERVED.has(v)) throw new Error(`plugin ${ent.name}: verb "${verb}" is not allowed`);
            if (verbs.has(v)) throw new Error(`plugin ${ent.name}: verb "${v}" is taken by ${verbs.get(v).plugin}`);
            if (typeof run !== 'function') throw new Error(`plugin ${ent.name}: ${v} needs a function`);
            verbs.set(v, { plugin: ent.name, run, help: String(help).slice(0, 200) });
            row.commands.push(v);
          },
        };
        for (const [v, c] of Object.entries(p.commands ?? {})) api.registerCommand(v, typeof c === 'function' ? c : c.run, c.help);
        await p.onStart?.(api);
      } catch (e) {
        row.error = e.message;
        for (const [v, c] of verbs) if (c.plugin === ent.name) verbs.delete(v);
        row.commands = [];
        base.log(`plugin ${ent.name} failed: ${e.message}`);
      }
    }
  }
  // Plugs into commands.mjs runExtra: { help, run(verb, arg) -> reply string | undefined }.
  const command = {
    get help() { return [...verbs].map(([v, c]) => `pc ${v}${c.help ? ` - ${c.help}` : ''}`).join('\n'); },
    async run(verb, arg) {
      const c = verbs.get(verb);
      if (!c) return undefined;
      try { const r = await c.run(arg); return r == null ? 'Done.' : String(r); }
      catch (e) { base.log(`plugin ${c.plugin} ${verb} failed: ${e.message}`); return `The ${c.plugin} plugin failed: ${e.message}`; }
    },
  };
  return { list, command };
}
