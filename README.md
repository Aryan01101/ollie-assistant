# Ollie

Ollie is an always-on, Jarvis-style desktop assistant for Windows. It lives in your tray with a small pet companion on the desktop, opens a quick bar on **Ctrl+Space**, and hands real work to agents built on the [Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI. Quick chat and screen glances run on local models through [Ollama](https://ollama.com). Mail, calendar, WhatsApp and a phone web app are optional and off until you turn them on.

Almost everything is configurable from one JSON file: the assistant's name, hotkey, command word, persona, models, folders and which features run at all. New commands are added with small plugins.

Licence: MIT

## Features

- **Quick bar and chat.** Press the hotkey, type a request. Plain chat goes to the local model; `pc <task>` starts a mission.
- **Missions and agents.** A planner splits a task into steps and runs Claude Code agents for them, each on a card you can watch, stop or continue (`pc status`, `pc stop 3`, `pc more <task>`). Model tiers (fast, smart, best) can be remapped in config.
- **Approvals.** Every agent tool call passes Ollie's guard. Risky calls wait on an approval card you answer in the app, the bar, the phone app or WhatsApp (`pc allow 2`, `pc deny 2`). See [Safety model](#safety-model).
- **Desktop pet.** A small companion whose face and colour follow what Ollie is doing. It can be hidden or recoloured.
- **Local models.** Chat, triage and one-line screen glances run on Ollama models you choose. Ollie unloads them while your heavy apps or games run.
- **Day planning and focus.** Goals, a daily plan, nudges, an evening closeout, a focus coach that can close distracting apps you list, and levels and claims for finished work.
- **Hub.** A dashboard window for missions, goals, projects, GitHub repos, recent Claude Code sessions, settings, plugins and what Ollie knows about you.
- **Optional: mail and calendar** (Outlook through Microsoft Graph, with your own app registration). Mail is triaged; replies are saved as drafts for you to send.
- **Optional: WhatsApp** bridge for commands from your phone (off by default, see the caveat below).
- **Optional: phone / second-computer web app** served by Ollie with a bearer token, HTTPS and certificate pinning when it listens beyond this PC.
- **Optional: scout, self-upgrade, ideas, fleet.** Background web searches for opportunities, Ollie improving its own code in a git worktree (tested, and installed only after you approve), and signed updates to your other machines.
- **Plugins.** Drop a folder with an `index.mjs` in your plugins folder to add `pc <verb>` commands.

## Requirements

- Windows 10 or 11
- Node.js 24 or newer
- [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code), signed in (`claude` on PATH, or set `models.claudePath`)
- Optional: [Ollama](https://ollama.com) with a chat and a vision model, for example `ollama pull qwen3:8b` and `ollama pull qwen2.5vl:7b`
- Optional: [GitHub CLI](https://cli.github.com) (`gh`), for the GitHub page and claim checks
- Optional: git, for self-upgrade, ideas and fleet

## Install and run

```powershell
git clone https://github.com/Aryan01101/ollie-assistant.git
cd ollie-assistant\src
npm ci
npm start
```

`npm ci` must be allowed to run install scripts: Electron's `postinstall` downloads the Electron binary. Do not use `--ignore-scripts`, and if your npm setup blocks scripts, allow them for `electron`.

`npm run dist` builds a Windows installer into `src\dist` with electron-builder.

Optional: `node scripts\install-stop-hook.mjs` adds Ollie's Stop hook to your Claude Code user settings so finished Claude Code sessions are reported to Ollie (`--remove` takes it out). The hook points at the installed copy under `%LOCALAPPDATA%\Programs\ollie`, so run it after installing.

## Configuration

Ollie reads one file: `%APPDATA%\Ollie\config.json` (or the path in the `OLLIE_CONFIG` environment variable). Start from the example:

```powershell
mkdir $env:APPDATA\Ollie -Force
copy config.example.json $env:APPDATA\Ollie\config.json
```

Every key is optional; anything you leave out uses the default. A value of the wrong type is ignored and reported, keys starting with `_` are notes. Restart Ollie after a change. **No secrets go in this file.**

| Section | What it controls |
|---|---|
| `assistant` | `name` (window title, tray, persona), `hotkey` (an Electron accelerator such as `Control+Space` or `Alt+J`), `commandPrefix` (the word before commands, default `pc`), `callUser` (how it addresses you), `persona` (extra tone lines), `mission` (its one-line purpose) |
| `user` | Your `name`, `github` login (`''` = read it from `gh`) and `timezone` (an IANA name like `Europe/London`, `''` = this PC's zone). Also editable in the hub. |
| `models` | `claudePath`, `tiers` (e.g. `{ "best": "smart" }` to never use the largest model), `backlog` (model for the daily goal backlog), `ollamaUrl`, `keepAlive`, `local.chat` and `local.vision` (Ollama model names) |
| `features` | On/off switches for whole features: `whatsapp`, `mail`, `calendar`, `coach`, `scout`, `mind`, `dayplan`, `nudges`, `levels`, `closeout`, `upgrade`, `ideas`, `fleet`, `github`, `projects`, `look`, `vision`, `remote`, `plugins`. WhatsApp, mail, calendar, scout, upgrade, ideas and fleet are off by default. |
| `folders` | `dataDir` (default `%LOCALAPPDATA%\Ollie\data`; `OLLIE_DATA_DIR` wins), `projectsDir` (default `~\OllieProjects`, where missions start), `projectRoots` (extra folders scanned for projects), `repo` (this checkout), `worktreeRoot` (where self-upgrades are built) |
| `microsoft` | `clientId` and `tenant` (`consumers`, `organizations` or `common`) of your own app registration, for mail and calendar |
| `remote` | `host`, `port` (default `127.0.0.1:47821`) and `publicUrl` of the phone web app |
| `pet` | `show`, `color` (any CSS colour, `''` = follows activity), `trackCursor` |
| `yield` | `heavyApps` and `games` (exe names or path fragments) that make Ollie unload its local models, `minFreeGb`, `resumeAfterMin` |
| `coach` | First-run `blockList` (apps closed during a focus block you start) and `quietHours` |
| `scout` | `location`, `queries`, `themes`, `pitch` for background opportunity searches |
| `mind` | `seedGoals` added once on first start, e.g. `[{ "title": "Run a 10k", "due": "2027-06-01" }]` |
| `levels` | `headlineGoals`: claim kinds that together unlock the top rank (`[]` = points only); `claimKinds`: your own achievement kinds (`{ label, tier, stat }`), added to the defaults |
| `plugins` | `disabled`: plugin folder names to skip. A plugin's own settings go in a top-level section named after it. |

A minimal config that renames the assistant and changes the hotkey:

```json
{
  "assistant": { "name": "Jarvis", "hotkey": "Alt+J", "callUser": "sir" },
  "yield": { "heavyApps": ["blender.exe"] }
}
```

## Credentials

Ollie ships with no accounts, keys or app ids. You bring your own:

- **Claude Code:** sign in with the `claude` CLI as usual. Ollie runs it; it never sees your credentials.
- **GitHub:** run `gh auth login`. Ollie calls `gh` and never stores a GitHub token.
- **Microsoft (mail and calendar):** register your own app in Microsoft Entra (App registrations, New registration). Choose the account types you need, enable *Allow public client flows* (device-code sign-in, no secret), add the delegated Microsoft Graph permissions `offline_access`, `Mail.Read`, `Mail.ReadWrite` and `Calendars.Read`, then put the Application (client) ID in `microsoft.clientId`, set `features.mail` / `features.calendar` to `true` and sign in from the hub's settings. `config.example.json` has the step-by-step notes.
- **Where tokens live:** sign-in tokens (mail, calendar, fleet key) are encrypted with Windows DPAPI through Electron's `safeStorage` and saved in Ollie's data folder. They are never written to `config.json`. The phone app's access token is copied from the hub.

## Writing a plugin

A plugin is a folder `%APPDATA%\Ollie\plugins\<name>\index.mjs` (lower-case name). It exports an object with an optional `description`, `commands` and `onStart(api)`. This is the bundled example in `src/plugins/dice`:

```js
import { randomInt } from 'node:crypto';

export default {
  name: 'dice',
  description: 'Rolls dice: pc roll 2d6',
  commands: {
    roll: {
      help: 'roll dice, e.g. pc roll 2d6',
      run(arg) {
        const m = /^(\d{1,2})?d(\d{1,3})$/i.exec(String(arg || 'd6').trim());
        const n = Number(m?.[1] || 1), sides = Number(m?.[2]);
        if (!m || !n || n > 20 || !sides) return 'Try "pc roll 2d6" (up to 20 dice).';
        const rolls = Array.from({ length: n }, () => randomInt(1, sides + 1));
        return rolls.length > 1 ? `${rolls.join(' + ')} = ${rolls.reduce((a, b) => a + b, 0)}` : `You rolled ${rolls[0]}.`;
      },
    },
  },
  onStart(api) { api.log('ready'); },
};
```

- `commands` maps a verb to a function `run(arg)` (or `{ run, help }`) that returns the reply text. The verb is then reachable as `<prefix> <verb> <arg>` from chat, the quick bar and WhatsApp.
- `onStart(api)` gets `api.name`, `api.config` (a copy of the top-level config section named after the plugin), `api.say(text)`, `api.notify(text)`, `api.log(msg)` and `api.registerCommand(verb, fn, help)`.
- Verbs are lower-case and cannot replace built-ins (`help`, `status`, `stop`, `allow`, `deny`, `new`, `sessions`, `resume`, `mail`, `draft`, `more`). The first plugin to claim a verb keeps it. A plugin that throws while loading is listed with its error and its verbs are dropped.
- The hub lists loaded plugins and their commands.

**Plugins are trusted code.** They run inside Ollie's main process with your full user rights. Install only plugins you have read.

## Safety model

Agents are Claude Code processes started by Ollie with a PreToolUse hook. Every tool call goes through `src/core/guard.mjs` before it runs; the hook fails closed (any error denies).

- **Levels.** `watch` allows read-only tools only. `assist` allows reads and sends everything else to an approval card. `master` allows ordinary work; while you are away, risky calls (sending, publishing and the like) still wait on a card. The hard rules below apply at every level. Background jobs can be capped to a lower level and a tool allowlist, and a cap only ever lowers.
- **Hard rules, at every level:** no elevation (`runas`, UAC bypasses), no encoded PowerShell, no permanent deletes (agents move files to the Recycle Bin with `ollie-trash` instead), no writes to Ollie's own code, data control files, config folder, Windows or Program Files, no reads of Ollie's private data (tokens, mail, chats), no edits to Claude Code's own settings, no git ref rewrites or hook redirects. Agents never submit applications, sign up, buy or accept terms in your name.
- **Approval cards** wait up to 12 hours and can be answered from the hub, quick bar, phone app or WhatsApp.
- **The core** talks to hooks over localhost with a random token; levels live only in the core's memory, not in a file an agent could edit.
- **Limits:** the guard is a best-effort filter, not a sandbox. An agent running as your Windows user can still reach anything that user can. For strong isolation, run agents under a separate Windows account.

## WhatsApp caveat

The WhatsApp bridge uses [Baileys](https://github.com/WhiskeySockets/Baileys), an **unofficial** WhatsApp Web library. WhatsApp does not support it and accounts that use it can be restricted or banned. It is off by default. If you turn on `features.whatsapp`, Ollie shows a QR code on first start to link this PC as a device, and it acts only on messages you send to yourself that start with the command prefix. Use it at your own risk.

## Testing

```powershell
cd src
npm test
```

The tests use Node's built-in runner (`node --test`) and need no network or accounts. `src/core/core-manifest.test.mjs` is a tripwire over the protected core files; after an intended change to one of them, run `node scripts/core-manifest.mjs --write` from the repo root.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and small, tested pull requests are welcome.

## Licence

[MIT](LICENSE) © 2026 Ollie contributors
