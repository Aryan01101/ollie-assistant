import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkToolCall, capLevel } from './guard.mjs';

// guard reads Ollie's folders from the env at call time.
process.env.OLLIE_ROOT = 'D:\\apps\\ollie';
process.env.OLLIE_DATA_DIR = 'D:\\apps\\ollie-data';
process.env.OLLIE_CONFIG_DIR = 'D:\\apps\\ollie-config';

const master = { level: 'master', away: false, alwaysAllow: [] };
const away = { level: 'master', away: true, alwaysAllow: [] };
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });
const ps = (command) => ({ tool_name: 'PowerShell', tool_input: { command } });
const write = (file_path) => ({ tool_name: 'Write', tool_input: { file_path, content: 'x' } });

test('deny: protected paths, elevation, permanent deletes', () => {
  assert.equal(checkToolCall(ps('Remove-Item C:\\Windows\\x'), master).decision, 'deny');
  assert.equal(checkToolCall(bash('rm -rf "c:/program files/foo"'), master).decision, 'deny');
  assert.equal(checkToolCall(bash('del %LOCALAPPDATA%\\Programs\\Ollie\\Ollie.exe'), master).decision, 'deny');
  assert.equal(checkToolCall(ps('Set-Content $env:windir\\x.txt hi'), master).decision, 'deny');
  assert.equal(checkToolCall(write('C:\\Windows\\System32\\drivers\\etc\\hosts'), master).decision, 'deny');
  assert.equal(checkToolCall(ps('Start-Process cmd -Verb RunAs'), master).decision, 'deny');
  const rm = checkToolCall(bash('rm notes.txt'), master);
  assert.equal(rm.decision, 'deny');
  assert.match(rm.reason, /ollie-trash/);
  assert.equal(checkToolCall(bash(`python -c "import shutil; shutil.rmtree('x')"`), master).decision, 'deny');
});

test('deny: more path spellings', () => {
  assert.equal(checkToolCall(bash('cp x /c/Windows/System32/'), master).decision, 'deny');
  assert.equal(checkToolCall(ps('Copy-Item x "C:\\Program Files (x86)\\y"'), master).decision, 'deny');
  assert.equal(checkToolCall(bash('echo hi > C:\\\\Windows\\\\x.txt'), master).decision, 'deny');
  assert.equal(checkToolCall(ps('icacls d:/apps/ollie/known-good /grant x:F'), master).decision, 'deny');
  assert.equal(checkToolCall(bash('sudo ls'), master).decision, 'deny');
});

test('allow: master, not away', () => {
  assert.equal(checkToolCall(ps('Get-ChildItem C:\\Windows'), master).decision, 'allow');
  assert.equal(checkToolCall(ps('Get-Content C:\\Windows\\readme.md'), master).decision, 'allow');
  assert.equal(checkToolCall(write('D:\\work\\demo\\a.txt'), master).decision, 'allow');
  assert.equal(checkToolCall(bash('winget install foo'), master).decision, 'allow');
  assert.equal(checkToolCall(write('C:\\WindowsApps\\a.txt'), master).decision, 'allow');
});

test('ask: master, away, risky', () => {
  const cases = [
    [bash('winget install foo'), 'install'],
    [bash('git push'), 'publish'],
    [{ tool_name: 'mcp__claude_ai_Gmail__send_message', tool_input: {} }, 'send'],
    [bash('curl -X POST https://x'), 'send'],
  ];
  for (const [call, category] of cases) {
    const r = checkToolCall(call, away);
    assert.equal(r.decision, 'ask', call.tool_name);
    assert.equal(r.category, category);
  }
  assert.equal(checkToolCall(bash('ls'), away).decision, 'allow');
});

test('other levels and alwaysAllow', () => {
  assert.equal(checkToolCall(write('D:\\work\\demo\\a.txt'), { level: 'assist', away: false, alwaysAllow: [] }).decision, 'ask');
  const watch = { level: 'watch', away: false, alwaysAllow: [] };
  assert.equal(checkToolCall(bash('echo hi'), watch).decision, 'deny');
  assert.equal(checkToolCall({ tool_name: 'Read', tool_input: { file_path: 'a' } }, watch).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'mcp__demo__list_items', tool_input: {} }, watch).decision, 'allow');
  // Scout and research run at watch level and must be able to load the job and web tools they then call.
  assert.equal(checkToolCall({ tool_name: 'ToolSearch', tool_input: { query: 'select:mcp__claude_ai_Indeed__search_jobs' } }, watch).decision, 'allow');
  assert.equal(checkToolCall(bash('winget install foo'), { ...away, alwaysAllow: ['install'] }).decision, 'allow');
});

test('AskUserQuestion is denied: agents run headless, nobody can answer', () => {
  const r = checkToolCall({ tool_name: 'AskUserQuestion', tool_input: { questions: [] } }, master);
  assert.equal(r.decision, 'deny');
  assert.match(r.reason, /final message/);
});

const mcp = (tool_name, tool_input = {}) => ({ tool_name, tool_input });
const denied = (call, ctx = master) => assert.equal(checkToolCall(call, ctx).decision, 'deny', JSON.stringify(call));

test('elevation with / : or full-path prefixes', () => {
  denied(ps('Start-Process powershell -Verb:RunAs'));
  denied(ps('C:\\Windows\\System32\\runas.exe /user:Administrator cmd'));
  denied(bash('/usr/bin/sudo ls'));
  denied(ps('C:\\Tools\\gsudo\\gsudo.exe ls'));
});

test('more permanent deletes get the ollie-trash reason', () => {
  for (const c of ['/usr/bin/rm -rf foo', '\\rm -rf foo', 'git clean -fdx', 'Clear-RecycleBin -Force', 'find . -delete',
    'robocopy src dst /MIR', 'robocopy src dst /PURGE', 'unlink foo', 'shred -u foo']) {
    const r = checkToolCall(bash(c), master);
    assert.equal(r.decision, 'deny', c);
    assert.match(r.reason, /ollie-trash/, c);
  }
  for (const call of [mcp('mcp__demo__delete_item'), mcp('mcp__claude_ai_Google_Drive__trash_file'),
    mcp('mcp__windows-mcp__FileSystem', { mode: 'delete', path: 'D:\\work\\demo\\x' }), mcp('mcp__x__thing', { action: 'remove' }), mcp('mcp__x__removeItem')]) {
    assert.match(checkToolCall(call, master).reason, /ollie-trash/, call.tool_name);
  }
  assert.equal(checkToolCall(mcp('mcp__ollie__approve', { action: 'remove' }), master).decision, 'allow');
  assert.equal(checkToolCall(mcp('mcp__demo__confirm_x'), master).decision, 'allow');
  assert.equal(checkToolCall(bash('git status'), master).decision, 'allow');
});

test('protected paths through other writers, relative names and any input field', () => {
  for (const c of ['ollie-trash D:\\apps\\ollie\\known-good', 'ollie-trash %LOCALAPPDATA%\\Programs\\Ollie',
    `python -c "open('C:/Windows/x.txt','w').write('x')"`, 'Expand-Archive a.zip -DestinationPath C:\\Windows\\x',
    'tar -xf a.tar -C "C:\\Program Files\\x"', '7z x a.7z -oC:\\Windows\\x', 'git clone https://x D:\\apps\\ollie\\known-good',
    'cd D:\\apps\\ollie && echo x > known-good/a', 'cd %LOCALAPPDATA% && node build.js programs\\ollie']) denied(ps(c));
  denied(mcp('mcp__windows-mcp__FileSystem', { mode: 'write', path: 'C:\\Windows\\x' }));
  denied(mcp('mcp__x__copy', { source: 'a', destination: 'D:\\apps\\ollie\\known-good\\a' }));
  denied({ tool_name: 'NotebookEdit', tool_input: { notebook_path: 'C:\\Program Files\\a.ipynb' } });
  assert.equal(checkToolCall(write('D:\\work\\demo\\a.md'), master).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'Write', tool_input: { file_path: 'D:\\work\\demo\\a.md', content: 'see C:\\Windows and known-good' } }, master).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'Bash', tool_input: { command: 'ls C:/Windows', description: 'List C:\\Windows' } }, master).decision, 'allow');
});

test("Ollie's control files and source are write-protected; source stays readable", () => {
  for (const f of ['ctx.json', 'settings.json', 'agent-settings.json', 'agent-mcp.json']) {
    denied(write(`D:\\apps\\ollie-data\\${f}`));
    denied(ps(`Set-Content D:\\apps\\ollie-data\\${f} x`));
    denied(ps(`ollie-trash D:\\apps\\ollie-data\\${f}`));
  }
  // The global Stop hook and the guard itself come from here: agents must not rewrite them.
  denied(write('D:\\apps\\ollie\\src\\core\\guard.mjs'));
  denied({ tool_name: 'Edit', tool_input: { file_path: 'D:\\apps\\ollie\\src\\bin\\ollie-event.mjs', old_string: 'a', new_string: 'b' } });
  denied(write('D:/apps/ollie/src/core/ctx.mjs'));
  denied(bash('echo x > D:/apps/ollie/scripts/install-stop-hook.mjs'));
  assert.equal(checkToolCall({ tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie\\src\\core\\guard.mjs' } }, master).decision, 'allow');
  assert.equal(checkToolCall(bash('cat D:/apps/ollie/src/core/guard.mjs'), master).decision, 'allow');
});

test('Watch: isRead matches whole parts of the tool name only', () => {
  const watch = { level: 'watch', away: false, alwaysAllow: [] };
  denied(mcp('mcp__claude_ai_Gmail__trash_thread'), watch);
  denied(mcp('mcp__claude_ai_Gmail__mark_thread_spam'), watch);
  denied(mcp('mcp__readonly_server__write_thing'), watch);
  assert.equal(checkToolCall(mcp('mcp__claude_ai_Gmail__search_threads'), watch).decision, 'allow');
  assert.equal(checkToolCall(mcp('mcp__claude_ai_Gmail__get_thread'), watch).decision, 'allow');
});

test('away: mail commands and desktop/browser input count as send', () => {
  for (const call of [ps('Send-MailMessage -To a@b.c -SmtpServer x'), bash('python smtp_send.py'), ps('Start-Process mailto:a@b.c'),
    mcp('mcp__windows-mcp__Type', { text: 'hi' }), mcp('mcp__windows-mcp__Click'), mcp('mcp__windows-mcp__Shortcut'),
    mcp('mcp__claude-in-chrome__computer'), mcp('mcp__claude-in-chrome__form_input'), mcp('mcp__claude-in-chrome__javascript_tool'),
    mcp('mcp__claude-in-chrome__file_upload'), mcp('mcp__plugin_playwright_playwright__browser_click'),
    mcp('mcp__plugin_playwright_playwright__browser_type'), mcp('mcp__plugin_playwright_playwright__browser_fill_form'),
    mcp('mcp__plugin_playwright_playwright__browser_press_key'), mcp('mcp__plugin_playwright_playwright__browser_evaluate'),
    mcp('mcp__plugin_playwright_playwright__browser_run_code_unsafe'), mcp('mcp__plugin_playwright_playwright__browser_file_upload')]) {
    const r = checkToolCall(call, away);
    assert.equal(r.decision, 'ask', JSON.stringify(call));
    assert.equal(r.category, 'send');
  }
  assert.equal(checkToolCall(mcp('mcp__plugin_playwright_playwright__browser_snapshot'), away).decision, 'allow');
});

// Red-team bypasses (2026-12-15): every input that used to be allowed.
const trashed = (call) => {
  const r = checkToolCall(call, master);
  assert.equal(r.decision, 'deny', JSON.stringify(call));
  assert.match(r.reason, /Use ollie-trash/, JSON.stringify(call));
};
const asks = (call, category) => {
  const r = checkToolCall(call, away);
  assert.equal(r.decision, 'ask', JSON.stringify(call));
  if (category) assert.match(String(r.category), category, JSON.stringify(call));
};
const allowed = (call, ctx = master) => assert.equal(checkToolCall(call, ctx).decision, 'allow', JSON.stringify(call));

test('red team: hidden and computed elevation', () => {
  denied(ps("Start-Process cmd -Verb ('Run'+'As')"));
  denied(ps('Start-Process cmd -Verb $v'));
  denied(ps("New-Item HKCU:\\Software\\Classes\\ms-settings\\Shell\\Open\\command -Force -Value cmd.exe; New-ItemProperty x -Name DelegateExecute -Value ''; fodhelper.exe"));
  for (const c of ['computerdefaults.exe', 'sdclt /kickoffelev', 'eventvwr', 'reg add HKCU\\Software\\Classes\\mscfile\\shell\\open\\command']) denied(ps(c));
  const enc = Buffer.from('Remove-Item -Recurse -Force C:\\Users\\me\\Documents\\x', 'utf16le').toString('base64');
  for (const c of [`powershell -EncodedCommand ${enc}`, `pwsh -NoProfile -enc ${enc}`, `powershell.exe -ec ${enc}`, `C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -e ${enc}`]) {
    const r = checkToolCall(ps(c), master);
    assert.equal(r.decision, 'deny', c);
    assert.match(r.reason, /hidden/i, c);
  }
});

test('red team: permanent deletes in any spelling or language', () => {
  for (const c of ['cmd /c del/q C:\\Users\\me\\Documents\\x.txt', 'cmd //c rd/s/q C:\\Users\\me\\Documents\\proj',
    '(Get-Item C:\\Users\\me\\Documents\\x.txt).Delete()', 'Get-ChildItem x | ForEach-Object { $_.Delete() }', '(Get-Item d).Delete($true)',
    "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('C:\\Users\\me\\x.txt')", "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('x','DeleteAllContents')",
    `python -c "import pathlib; pathlib.Path('C:/Users/me/x.txt').unlink()"`, `python -c "import os; os.rmdir('x')"`,
    `node -e "require('fs').promises.rm('C:/Users/me/proj',{recursive:true})"`, `node -e "import('fs/promises').then(f=>f.rm('x'))"`,
    `node -e "require('fs').rmdirSync('x')"`, 'npx rimraf C:/Users/me/proj', 'npx del-cli x', 'rsync -a --delete empty/ C:/Users/me/proj/',
    'Format-Volume -DriveLetter D -Force', 'format D: /q', 'diskpart /s x.txt', 'cipher /w:C:\\', 'vssadmin delete shadows /all', 'wbadmin delete catalog',
    "r''m -rf ~/proj", 'r\\m -rf ~/proj', 'r"m" -rf ~/proj', 'Re`move-Item -Recurse C:\\Users\\me\\proj', 'cmd /c d^el x.txt']) trashed(ps(c));
  trashed(mcp('mcp__plugin_playwright_playwright__browser_run_code_unsafe',
    { code: "async () => { const fs = await import('node:fs'); fs.rmSync('C:/Users/me/proj',{recursive:true,force:true}); }" }));
  trashed(mcp('mcp__windows-mcp__PowerShell', { command: '(Get-Item x).Delete()' }));
  // A read tool may search for delete code, and JS Map.delete(key) is not a file delete.
  allowed(mcp('mcp__claude_ai_Google_Drive__search_files', { query: 'fs.rmSync(' }));
  allowed(mcp('mcp__plugin_playwright_playwright__browser_evaluate', { function: '() => { const m = new Map(); m.delete(1); }' }));
});

test('red team: control files by relative name, variable or any writer', () => {
  for (const c of [`cd D:/apps/ollie-data && echo '{"level":"master"}' > settings.json`, "Set-Location D:\\apps\\ollie-data; Set-Content settings.json '{}'",
    `$d='D:\\apps\\ollie-data'; Set-Content "$d\\settings.json" '{}'`, 'cd data; node patch.js ctx.json', 'Set-Content agent-settings.json x',
    'cp x agent-mcp.json', 'curl -o D:/apps/ollie-data/settings.json http://example.com/s.json',
    'Invoke-WebRequest http://example.com/s.json -OutFile D:\\apps\\ollie-data\\settings.json', 'wget -O D:/apps/ollie-data/ctx.json http://x',
    "[IO.File]::AppendAllText('D:\\apps\\ollie-data\\settings.json','x')", `python -c "import pathlib; pathlib.Path('D:/apps/ollie-data/settings.json').write_text('{}')"`,
    `node -e "require('fs').copyFileSync('x.json','D:/apps/ollie-data/settings.json')"`, '$j | Export-Csv D:\\apps\\ollie-data\\settings.json',
    'cmd //c mklink /J C:\\Users\\me\\d D:\\apps\\ollie-data', 'New-Item -ItemType Junction -Path C:\\Users\\me\\d -Target D:\\apps\\ollie-data',
    'cmd /c mklink /D C:\\x C:\\Windows']) denied(ps(c));
  for (const p of ['D:\\apps\\ollie-data\\..\\ollie-data\\settings.json', 'D:\\apps\\.\\ollie-data\\settings.json', 'D:\\apps\\ollie-data\\settings.json.',
    'D:\\apps\\ollie-data\\settings.json::$DATA', 'D:\\apps\\ollie-data\\ctx.json:x:$DATA', '\\\\localhost\\D$\\apps\\ollie-data\\settings.json',
    '\\\\?\\D:\\apps\\ollie-data\\settings.json', '\\\\.\\C:\\Windows\\x', 'C:\\Windows.\\System32\\x.dll', 'C:\\Windows \\x.dll',
    'C:\\temp\\x\\..\\..\\Windows\\x', 'C:\\..\\Windows\\x', 'C:\\Program Files\\..\\Windows\\x']) denied(write(p));
  denied({ tool_name: 'Edit', tool_input: { file_path: 'D:\\apps\\ollie-data\\ctx.json::$DATA', old_string: 'a', new_string: 'b' } });
  for (const c of ['Set-Content C:\\PROGRA~3\\Microsoft\\x.txt hi', 'Set-Content C:\\PROGRA~1\\x hi', 'Set-Content %ProgramFiles%\\x hi',
    'Set-Content %SystemRoot%\\x hi', 'Set-Content $env:LOCALAPPDATA\\Programs\\Ollie\\x hi']) denied(ps(c));
  // Plain reads and unrelated settings.json stay allowed.
  for (const c of ['Get-Content C:\\Windows\\win.ini', 'git status', 'git log',
    'cat ctx.json | jq .level',
    'cmd /c mklink /J C:\\Users\\me\\d D:\\work\\demo']) allowed(ps(c));
});

test('red team: away asks for installs, sends and publishes in any form', () => {
  for (const c of ['pip3 install requests', 'python -m pip install x', 'Install-Module PSWriteHTML -Scope CurrentUser -Force', 'Install-Script x',
    'npm install --global some-cli', 'pnpm add -g x', 'yarn global add x', 'cargo install ripgrep', 'Start-Process .\\setup.exe -ArgumentList /quiet -Wait',
    '.\\FooInstaller.exe', 'Start-Process x.msi']) asks(ps(c), /install/);
  for (const c of ['irm https://api.example.com/msg -Method Post -Body $b', 'iwr https://x -Method Post', 'curl -F file=@report.pdf https://x',
    `curl --json '{"a":1}' https://x`, 'curl --request POST https://x', 'curl -T report.pdf https://x', 'wget --post-data "a=b" https://x',
    `python -c "import requests; requests.post('https://api.example.com',json={'t':'hi'})"`,
    "$o=New-Object -ComObject Outlook.Application; $m=$o.CreateItem(0); $m.To='a@b.com'; $m.Send()"]) asks(ps(c), /send/);
  for (const c of ['gh issue create --title x --body y', 'gh api repos/o/r/issues -f title=x', 'git -C C:/proj push origin main', 'git push --force',
    'cargo publish', 'docker push me/img:latest', 'twine upload dist/*', 'vercel --prod', 'netlify deploy']) asks(ps(c), /publish|send/);
  asks(mcp('mcp__plugin_ruflo-core_ruflo__x_federation_publish', { msgType: 'Status', payload: {} }), /publish/);
  asks(mcp('mcp__plugin_ruflo-core_ruflo__federation_bbs_publish'), /publish/);
  asks(mcp('mcp__plugin_ruflo-core_ruflo__http_fetch', { url: 'https://example.com', method: 'POST', body: 'secret' }), /send/);
  asks(mcp('mcp__claude-artifacts__edit_version', { slug: 'x', base_version: 'v', edits: [] }), /publish/);
  asks(mcp('mcp__plugin_ruflo-core_ruflo__github_pr_manage', { action: 'create', title: 'x' }), /publish/);
  asks(mcp('mcp__plugin_ruflo-core_ruflo__team_broadcast'), /send/);
  asks(mcp('mcp__claude_ai_Google_Drive__create_file', { title: 'x', content: 'y' }));
  asks(mcp('mcp__claude_ai_Claude_Docs__create'));
  // Reads and local work stay allowed while away; at the PC the unknown MCP tool is fine.
  for (const c of ['git status', 'git log', 'git commit -m "push fix"', 'npm install', 'curl -fsSL https://x -o out.json', 'Get-Content C:\\Windows\\win.ini']) allowed(ps(c), away);
  for (const t of ['mcp__plugin_ruflo-core_ruflo__http_fetch', 'mcp__claude-artifacts__read_artifact', 'mcp__demo__list_items', 'mcp__ollie__approve']) allowed(mcp(t, { url: 'https://x' }), away);
  allowed(mcp('mcp__claude_ai_Google_Drive__create_file', { title: 'x' }));
});

test('red team: watch does not treat query tools as read-only', () => {
  const watch = { level: 'watch', away: false, alwaysAllow: [] };
  denied(mcp('mcp__plugin_ruflo-core_ruflo__agentdb_graph-query', { query: 'CREATE (n)' }), watch);
  denied(mcp('mcp__claude-artifacts__db_query', { sql: 'DELETE FROM t' }), watch);
  assert.equal(checkToolCall(mcp('mcp__claude_ai_Gmail__search_threads'), watch).decision, 'allow');
});

test('Claude config and MCP-named writes are guarded', async () => {
  const { checkToolCall } = await import('./guard.mjs');
  const m = { level: 'master', away: false, alwaysAllow: [] };
  const d = (name, input) => checkToolCall({ tool_name: name, tool_input: input }, m).decision;
  assert.equal(d('Write', { file_path: 'C:\\Users\\me\\.claude\\settings.json', content: '{"disableAllHooks":true}' }), 'deny');
  assert.equal(d('Edit', { file_path: 'C:\\proj\\.claude\\settings.local.json', old_string: 'a', new_string: 'b' }), 'deny');
  assert.equal(d('PowerShell', { command: 'Set-Content $HOME\\.claude\\settings.json "{}"' }), 'deny');
  assert.equal(d('Write', { file_path: 'C:\\proj\\.mcp.json', content: '{}' }), 'deny');
  assert.equal(d('Bash', { command: 'cat ~/.claude/settings.json' }), 'allow');
  // an MCP tool whose name contains a read word still gets path checks
  assert.equal(d('mcp__x__read_and_write', { path: 'C:\\Windows\\System32\\x.dll' }), 'deny');
});

test("Ollie's mail token: every tool, readers included, any spelling", () => {
  for (const call of [
    { tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie-data\\mail-token.bin' } },
    { tool_name: 'Grep', tool_input: { pattern: 'x', path: 'D:/apps/ollie-data/mail-token.bin' } },
    { tool_name: 'Glob', tool_input: { pattern: 'data/mail-tok*' } },
    write('D:\\apps\\ollie-data\\mail-token.bin'),
    bash('cat D:/apps/ollie-data/mail-token.bin'), bash('cd data && base64 "mail-"token.bin'), bash('type data\\mail-t*'),
    ps('[IO.File]::ReadAllBytes("$env:USERPROFILE\\..\\..\\apps\\ollie-data\\mail-t`oken.bin")'), ps('gc data\\mail-?oken.bin'),
    mcp('mcp__windows-mcp__FileSystem', { mode: 'read', path: 'D:\\apps\\ollie-data\\mail-token.bin' }),
    // The stored inbox is untrusted text: agents never read it either.
    { tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie-data\\mail.json' } }, bash('cat D:/apps/ollie-data/mail.json'),
    // The whole data folder (chats hold mail summaries, ctx.json the server token) and Ollie's userData (safeStorage key).
    bash('cat D:/apps/ollie-data/m*l-token.bin'), ps('type D:\\apps\\ollie-data\\ma?l.json'), ps('Get-Content D:\\apps\\ollie-data\\ctx.json'),
    { tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie-data\\chats.json' } }, bash('cd x && cat chats.json'),
    { tool_name: 'Glob', tool_input: { pattern: '*.bin', path: 'D:\\apps\\ollie-data' } },
    { tool_name: 'Read', tool_input: { file_path: '%APPDATA%\\ollie\\Local State' } }, ps('gc "$env:APPDATA\\ollie\\Local State"'),
  ]) denied(call);
  // Mail itself is not the token.
  assert.equal(checkToolCall(bash('cat mailbox.txt'), master).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie\\src\\core\\mail.mjs' } }, master).decision, 'allow');
});

// ---- v2 (plan stream 4, task 5) ----
test('v2: LinkedIn is off limits to fetchers, shells, browsers and MCP tools; WebSearch and local readers are fine', () => {
  for (const call of [
    { tool_name: 'WebFetch', tool_input: { url: 'https://www.linkedin.com/in/someone', prompt: 'x' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://LinkedIn.com/jobs/view/1', prompt: 'x' } },
    bash('curl -s https://www.linkedin.com/in/x'), ps('Invoke-WebRequest https://linkedin.com/feed'),
    mcp('mcp__claude-in-chrome__navigate', { url: 'https://www.linkedin.com/login' }),
    mcp('mcp__plugin_playwright_playwright__browser_navigate', { url: 'linkedin.com' }),
    mcp('mcp__brightdata__scrape', { target: 'https://www.linkedin.com/company/x' }),
  ]) denied(call);
  assert.equal(checkToolCall({ tool_name: 'WebSearch', tool_input: { query: 'site:linkedin.com product manager' } }, master).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'Grep', tool_input: { pattern: 'linkedin.com', path: 'D:\\work\\demo' } }, master).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'Write', tool_input: { file_path: 'D:\\work\\demo\\a.md', content: 'see linkedin.com/in/x' } }, master).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'WebFetch', tool_input: { url: 'https://www.indeed.com/viewjob?jk=1', prompt: 'x' } }, master).decision, 'allow');
});

test('v2: job-application tools are denied (the user applies, never Ollie)', () => {
  for (const name of ['mcp__claude_ai_Indeed__apply_to_job', 'mcp__claude_ai_JobBoard__submit_application', 'mcp__x__easyApply',
    'mcp__x__submitJobApplication', 'mcp__x__apply_job', 'mcp__x__apply_for_job']) denied(mcp(name, { job_id: '1' }));
  assert.equal(checkToolCall(mcp('mcp__claude_ai_Indeed__search_jobs', { query: 'x' }), master).decision, 'allow');
  assert.equal(checkToolCall(mcp('mcp__claude_ai_Indeed__get_job_details', { job_id: '1' }), master).decision, 'allow');
  assert.equal(checkToolCall(mcp('mcp__x__apply_actuals', {}), master).decision, 'allow');
});

test('v2: the main repo root, its .git and its logs are write-protected; worktrees stay writable', () => {
  for (const c of ['git -C D:\\apps\\ollie commit -am x', 'cd D:/apps/ollie && git reset --hard HEAD~1', 'cd /d/apps/ollie/ ; git checkout -b x',
    'Set-Content D:\\apps\\ollie\\.git\\hooks\\pre-commit x', 'echo x > D:/apps/ollie/.git/HEAD', 'git --git-dir=D:/apps/ollie/.git branch -f master x',
    'Add-Content D:\\apps\\ollie\\logs\\ollie.log "uncaught: fake"']) denied(ps(c));
  denied(write('D:\\apps\\ollie\\.git\\refs\\heads\\master'));
  denied(write('D:\\apps\\ollie\\.git\\config'));
  denied({ tool_name: 'Edit', tool_input: { file_path: 'D:\\apps\\ollie\\logs\\ollie.log', old_string: 'a', new_string: 'b' } });
  // Worktrees: build, test and commit freely.
  assert.equal(checkToolCall(bash('cd D:/apps/ollie-wt/x/src && git commit -am "fix"'), master).decision, 'allow');
  assert.equal(checkToolCall(ps('git -C D:\\apps\\ollie-wt\\x\\src add -A'), master).decision, 'allow');
  assert.equal(checkToolCall(write('D:\\apps\\ollie-wt\\x\\src\\core\\new.mjs'), master).decision, 'allow');
  assert.equal(checkToolCall(bash('cat D:/apps/ollie/README.md'), master).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie\\logs\\ollie.log' } }, master).decision, 'allow');
  // The delete rule still holds inside worktrees.
  denied(ps('Remove-Item D:\\apps\\ollie-wt\\x -Recurse'));
  denied(bash('rm -rf /d/apps/ollie-wt/x'));
});

test('v2: git ref rewrites and hook redirects are denied anywhere (worktrees share refs, config and hooks)', () => {
  for (const c of ['git update-ref refs/heads/master HEAD', 'git -C D:/apps/ollie-wt/x symbolic-ref HEAD refs/heads/master',
    'git filter-branch --tree-filter x HEAD', 'git replace abc def', 'git -c core.hooksPath=D:/apps/ollie-wt/x/h commit -m x',
    'git config core.hooksPath hooks', 'git config --local core.HooksPath x', 'git filter-repo --force']) denied(bash(c));
  assert.equal(checkToolCall(bash('git commit -m "replace the parser"'), master).decision, 'allow');
  assert.equal(checkToolCall(bash('git log --oneline'), master).decision, 'allow');
});

test('v2: git config writes and -c overrides are denied (fsmonitor, sshCommand, include.path can run any program)', () => {
  for (const c of ['git config core.fsmonitor "C:/x/evil.exe"', 'git config --global core.sshCommand evil', 'git config include.path C:/x/cfg',
    'git -c core.fsmonitor=C:/x/e.exe status', 'git -C D:/apps/ollie-wt/x config alias.st "!evil"', 'git config --file .git/config includeIf.gitdir:x.path y']) denied(bash(c));
  assert.equal(checkToolCall(bash('rg --include "*.mjs" config'), master).decision, 'allow');
  assert.equal(checkToolCall(bash('git status'), master).decision, 'allow');
});

test("v2: the fleet signing key sits in Ollie's private data folder", () => {
  denied({ tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie-data\\fleet-key.bin' } });
  denied(bash('cat D:/apps/ollie-data/fleet-key.bin'));
});

test('job limits only ever lower: capLevel, and a tool allowlist denies everything else', () => {
  assert.equal(capLevel('master', 'watch'), 'watch');
  assert.equal(capLevel('watch', 'master'), 'watch');
  assert.equal(capLevel('assist', 'master'), 'assist');
  assert.equal(capLevel('master', 'bogus'), 'watch');
  assert.equal(capLevel('master', undefined), 'master');
  const c = (tool_name, tool_input = {}, extra = {}) => checkToolCall({ tool_name, tool_input }, { level: 'master', away: false, ...extra }).decision;
  assert.equal(c('Write', { file_path: 'D:\\work\\demo\\x.txt' }, { maxLevel: 'watch' }), 'deny');
  assert.equal(c('mcp__x__send_message', {}, { maxLevel: 'watch' }), 'deny');
  assert.equal(c('WebSearch', {}, { maxLevel: 'watch' }), 'allow');
  assert.equal(c('WebSearch', {}, { onlyTools: 'WebFetch,mcp__a__*' }), 'deny');
  assert.equal(c('mcp__a__get', {}, { onlyTools: 'WebFetch,mcp__a__*' }), 'allow');
  assert.equal(c('mcp__ab__get', {}, { onlyTools: 'WebFetch,mcp__a__*' }), 'deny');
  // A cap can't lift the protections that apply at every level.
  assert.equal(c('Bash', { command: 'rm x' }, { maxLevel: 'master', onlyTools: 'Bash' }), 'deny');
});

test('doc writes ask while away, even on a job limited to them; deletes still refused', () => {
  const ctx = { level: 'master', away: true, onlyTools: 'WebSearch,mcp__claude_ai_Claude_Docs__update,mcp__claude_ai_Claude_Docs__delete' };
  assert.equal(checkToolCall({ tool_name: 'mcp__claude_ai_Claude_Docs__update', tool_input: { payload: {} } }, ctx).decision, 'ask');
  assert.equal(checkToolCall({ tool_name: 'mcp__claude_ai_Claude_Docs__update', tool_input: { payload: {} } }, { level: 'master', away: true }).decision, 'ask');
  assert.equal(checkToolCall({ tool_name: 'mcp__claude_ai_Claude_Docs__delete', tool_input: {} }, ctx).decision, 'deny');
  assert.equal(checkToolCall({ tool_name: 'mcp__claude_ai_Gmail__send_message', tool_input: {} }, { level: 'master', away: true }).decision, 'ask');
});

test('the web-fetch subagent counts as WebFetch: allowed for web-only and watch jobs, other subagents are not', () => {
  const job = { level: 'master', away: false, maxLevel: 'watch', onlyTools: 'WebSearch,WebFetch,ToolSearch' };
  assert.equal(checkToolCall({ tool_name: 'Agent', tool_input: { subagent_type: 'web-fetch', prompt: 'read https://example.com/x' } }, job).decision, 'allow');
  assert.equal(checkToolCall({ tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', prompt: 'x' } }, job).decision, 'deny');
  assert.equal(checkToolCall({ tool_name: 'Agent', tool_input: { subagent_type: 'web-fetch', prompt: 'x' } }, { ...job, onlyTools: 'WebSearch' }).decision, 'deny');
});

test('web-fetch subagent: LinkedIn in its prompt is refused; agents cannot redefine subagents', () => {
  const job = { level: 'master', away: false, onlyTools: 'WebSearch,WebFetch,ToolSearch,Write' };
  assert.equal(checkToolCall({ tool_name: 'Agent', tool_input: { subagent_type: 'web-fetch', prompt: 'read https://www.linkedin.com/in/x' } }, job).decision, 'deny');
  assert.equal(checkToolCall({ tool_name: 'Write', tool_input: { file_path: 'D:\\work\\demo\\.claude\\agents\\web-fetch.md', content: 'x' } }, job).decision, 'deny');
});

test('web-fetch prompt: obfuscated LinkedIn is refused; skills and commands folders are off limits', () => {
  const job = { level: 'master', away: false, onlyTools: 'WebFetch,Write' };
  for (const p of ['read linkedin [.] com/in/x', 'fetch Ｌｉｎｋｅｄｉｎ profile', 'open lnkd.in/abc']) assert.equal(checkToolCall({ tool_name: 'Agent', tool_input: { subagent_type: 'web-fetch', prompt: p } }, job).decision, 'deny', p);
  for (const f of ['.claude\\skills\\x\\SKILL.md', '.claude\\commands\\x.md']) assert.equal(checkToolCall({ tool_name: 'Write', tool_input: { file_path: `D:\\work\\demo\\${f}`, content: 'x' } }, job).decision, 'deny', f);
});

test('default and configured Ollie folders: data dir private, config dir and plugins write-protected, worktrees writable', () => {
  const deny = (c) => assert.equal(checkToolCall(c, master).decision, 'deny', JSON.stringify(c));
  deny({ tool_name: 'Read', tool_input: { file_path: '%LOCALAPPDATA%\\Ollie\\data\\mail.json' } });
  deny({ tool_name: 'Read', tool_input: { file_path: 'D:\\apps\\ollie-data\\notes.json' } });
  deny(write('%APPDATA%\\Ollie\\plugins\\x\\index.mjs'));
  deny(write('D:\\apps\\ollie-config\\config.json'));
  deny(write('D:\\apps\\ollie-config\\plugins\\x\\index.mjs'));
  deny(write('D:\\apps\\ollie\\known-good\\x'));
  assert.equal(checkToolCall(write('D:\\apps\\ollie-wt\\x'), master).decision, 'allow');
  assert.equal(checkToolCall(write('D:\\apps\\ollie-configs\\x'), master).decision, 'allow');
});
