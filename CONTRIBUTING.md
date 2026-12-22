# Contributing

Thanks for helping. Ollie is small on purpose, so please keep changes small too.

- **Style:** plain ESM `.mjs`, Node built-ins first, no new dependencies unless there is no other way. Short functions, comments only for the why.
- **Tests:** add or update a `*.test.mjs` next to the code you change, then run `cd src && npm test`. All tests must pass.
- **Safety code stays:** do not weaken `src/core/guard.mjs`, the PreToolUse hook, the approval cards, token checks, DPAPI storage or TLS pinning. If a change must touch them, say why in the pull request.
- **Protected core:** files listed in `src/core/protected-core.json` are checked by a tripwire test. After an intended change to one of them, run `node scripts/core-manifest.mjs --write` from the repo root and commit the updated manifest in the same pull request.
- **New features:** prefer a plugin (see `src/plugins/dice`) over a change to the core. If it must be in the core, put it behind a `features.<name>` switch in `src/core/config.mjs` and document it in `config.example.json`.
- **No personal data:** no real names, emails, paths, hostnames, tokens or app ids in code, tests or fixtures. Use neutral fixtures (`Sam Example`, `demo-app`, `C:\projects\demo`).

Open an issue first for anything large, so we can agree on the shape before you build it.
