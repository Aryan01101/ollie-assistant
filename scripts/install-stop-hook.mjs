// Adds (or with --remove, takes out) Ollie's Stop hook in Claude Code's user settings.
// Usage: node install-stop-hook.mjs [--remove] [--file <settings.json>]
// Idempotent; backs the file up first and keeps every other key and hook.
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';

const args = process.argv.slice(2);
const remove = args.includes('--remove');
const fi = args.indexOf('--file');
const file = fi >= 0 ? resolve(args[fi + 1]) : join(homedir(), '.claude', 'settings.json');
// The installed copy, which the guard write-protects: this hook runs unguarded in every Claude Code session,
// so it must never point at a file agents can edit (like the repo's src/).
// Forward slashes work whether Claude Code runs the hook through cmd or Git Bash.
const script = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'ollie', 'resources', 'app', 'bin', 'ollie-event.mjs').replaceAll('\\', '/');
const command = `node "${script}"`;
const MARK = 'ollie-event.mjs';

const settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const stop = settings.hooks?.Stop ?? [];
const ours = (h) => String(h?.command ?? '').includes(MARK);
const present = stop.some((g) => g.hooks?.some(ours));
const current = stop.some((g) => g.hooks?.some((h) => ours(h) && h.command === command));

if (remove ? !present : current) { console.log(`nothing to do (${file})`); process.exit(0); }
if (!remove && !existsSync(script)) console.warn(`warning: ${script} is missing; install the current Ollie build, or the hook stays silent`);

// Install also replaces an older Ollie hook (e.g. one pointing at the repo).
const kept = stop.map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !ours(h)) })).filter((g) => g.hooks.length);
if (!remove) kept.push({ hooks: [{ type: 'command', command, timeout: 5 }] });
settings.hooks ??= {};
if (kept.length) settings.hooks.Stop = kept; else delete settings.hooks.Stop;
if (!Object.keys(settings.hooks).length) delete settings.hooks;

if (existsSync(file)) copyFileSync(file, `${file}.bak-${Date.now()}`);
else mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
console.log(`${remove ? 'removed' : 'added'} Ollie Stop hook (${file})`);
