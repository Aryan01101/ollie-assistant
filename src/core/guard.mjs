// Hard safety rules for every agent tool call. No I/O: Ollie's own folders come from the env (OLLIE_ROOT, OLLIE_DATA_DIR,
// OLLIE_CONFIG_DIR, set by main for every agent and hook), with the default install locations as fallback.
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import os from 'node:os';

// Command-position word: start, whitespace, a shell separator or a path/flag prefix (/ \ :) before; end, separator, quote or .exe after.
const word = (list) => `(?:^|[\\s;|&('"/:\\\\])(?:${list})(?=\\.exe\\b|[\\s;|&)'"]|$)`;
// cmd builtins with a switch glued on: del/q, rd/s/q.
const glued = (list) => `(?:^|[\\s;|&('"])(?:${list})/`;

const ELEVATE = new RegExp(`${word('sudo|gsudo|runas')}|-verb[\\s:]+['"]?runas|-verb[\\s:]*[($]`
  + '|fodhelper|computerdefaults|sdclt|eventvwr|ms-settings/shell|delegateexecute|classes/exefile|mscfile');
// PowerShell accepts any prefix of -EncodedCommand (-e, -ec, -en, -enc...).
const ENCODED = /(?:^|[\s;|&('"/:])(?:powershell|pwsh)(?:\.exe)?(?=[\s'"])[^;|&]*?\s-(?:e|ec|en|enc[a-z]*)(?=[\s:'"]|$)/;
const REPO_ROOT = join(fileURLToPath(import.meta.url), '..', '..', '..');
// Relative paths (after cd) still name these folders.
const PROTECTED_NAMES = /known-good|programs\/ollie/;
// Control files named without a path. settings.json alone is too common, so it also needs "ollie" in the command.
const CONTROL = /\b(?:ctx|agent-settings|agent-mcp)\.json\b/;
// Ollie's private data, for every tool, readers included: the data folder (mail token, mail.json, chats, ctx token),
// Ollie's userData (%APPDATA%/ollie, whose Local State holds the safeStorage key), and the token/mail/chats file names.
// %LOCALAPPDATA%/ollie holds the default data and logs folders.
// shortcut: best-effort only, an agent that runs code as the same user can still build the path at run time;
// the real fix is running agents under a separate Windows account.
// PROTECTED (writes denied): system folders, the install dir, the repo root itself, its known-good copy, src, scripts, .git
// (master, refs, hooks, config) and logs, the control files in the data folder, and the config folder (config.json and user
// plugins: writing there is code execution in Ollie). Not <root>-wt: upgrade worktrees stay writable (the root only matches
// when a separator or the end follows it).
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const folder = (p) => esc(norm(p).replace(/\/+$/, ''));
let rules = { key: null };
function pathRules() {
  const e = process.env, home = os.homedir();
  const dirs = [e.OLLIE_ROOT || REPO_ROOT, e.OLLIE_DATA_DIR || join(e.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Ollie', 'data'),
    e.OLLIE_CONFIG_DIR || join(e.APPDATA || join(home, 'AppData', 'Roaming'), 'Ollie')];
  const key = dirs.join('|');
  if (rules.key === key) return rules;
  const [root, data, cfg] = dirs.map(folder);
  rules = {
    key,
    PROTECTED: new RegExp(`(?:c:/windows|c:/program files|c:/programdata/microsoft|/appdata/local/programs/ollie|${root}/(?:known-good|src|scripts|\\.git|logs)`
      + `|${root}/?(?=$|["'\\s;|&)\`])|${data}/(?:ctx|settings|agent-[\\w.-]*)\\.json|${cfg})(?=$|[/"'\\s;|&)\`])`),
    PRIVATE: new RegExp(`mail[-_.]?(?:tok|t?[*?[])|data/mail\\.json\\b|\\bchats\\.json\\b|(?:${data}|/appdata/roaming/ollie|/appdata/local/ollie)(?=$|[/"'\\s;|&)\`*?[])`),
  };
  return rules;
}
const CLAUDE_CFG = /\.claude\.json\b|\.claude\/(?:settings(?:\.local)?\.json|(?:hooks|plugins|agents|skills|commands|output-styles)\b)|\.mcp\.json\b|managed-settings|managed-mcp/;
const DELETE_WORDS = 'rm|del|erase|rd|rmdir|ri|remove-item|unlink|shred|clear-recyclebin';
// Deletes in any language: also checked on string fields of MCP tool inputs (code, script, js).
const DELETE_API = new RegExp(['::delete\\b', 'deletefile|deletedirectory', '\\.delete\\(\\s*(?:\\$true\\s*)?\\)', 'shutil\\.rmtree',
  'os\\.(?:remove|unlink|rmdir|removedirs)', '\\b(?:rm|rmdir|unlink)(?:sync)?\\s*\\(', 'fs\\.(?:rm|unlink)\\b', 'rmsync|rmdirsync|unlinksync',
  'rimraf|del-cli', 'rsync\\b[^;|&]*\\s--delete', '\\s-delete\\b', 'git\\s+clean\\b', 'robocopy\\b[^;|&]*\\/(?:mir|purge)\\b',
  'format-volume', '\\bformat(?:\\.com)?\\s+[a-z]:', 'diskpart', 'cipher\\b[^;|&]*\\/w', '(?:vssadmin|wbadmin)\\s+delete'].join('|'));
const DELETE = new RegExp(`${word(DELETE_WORDS)}|${glued('del|erase|rd|rmdir')}|${DELETE_API.source}`);
const WRITE = new RegExp(word(`${DELETE_WORDS}|mv|move|move-item|mi|cp|copy|copy-item|cpi|xcopy|robocopy|ren|rename|rename-item|rni|set-content|sc|add-content|ac|out-file|new-item|ni|mkdir|md|clear-content|tee|tee-object|icacls|cacls|takeown|set-acl|attrib|touch|sed|set-itemproperty|sp`
  + `|ollie-trash|expand-archive|tar|7z|7za|unzip|git|mklink`)
  + `|${glued('copy|xcopy|move|md|mkdir|ren|rename|mklink')}`
  + `|>(?!\\s*(?:&|\\$null|nul\\b|/dev/null))|::(?:delete|move|copy|write\\w*|append\\w*|create\\w*|replace)\\b|writefile|appendfile|copyfile|cpsync`
  + `|writeall\\w*|appendall\\w*|write_text|write_bytes|\\brename(?:sync)?\\s*\\(|shutil\\.|os\\.(?:remove|rename|replace|unlink)|open\\([^)]*,\\s*(?:mode\\s*=\\s*)?['"][wax]`
  + `|(?:curl|wget)\\b[^;|&]*\\s(?:-o|--output)|-outfile\\b|\\bexport-\\w+|-itemtype\\s+['"]?(?:junction|symboliclink|hardlink)`);
const LINK = new RegExp(`${word('mklink')}|-itemtype\\s+['"]?(?:junction|symboliclink|hardlink)|\\bln\\s+-\\w*s`);
// First words that only read; anything else naming a control file is treated as a change.
const READ_CMD = /^(?:cat|type|gc|get-content|head|tail|more|less|grep|rg|findstr|select-string|sls|ls|dir|gci|get-childitem|gi|get-item|test-path|jq|wc|convertfrom-json|select-object|where-object|format-list|fl|ft|out-string|cd|set-location|sl|pushd|echo)$/;

// v2: LinkedIn bans automation (scraping, logins); the user opens LinkedIn pages, agents never do.
const LINKEDIN = /linkedin\.com|lnkd\.in/;
// v2: Ollie never applies for a job; the user does. Tested on the MCP tool part, camelCase split.
const APPLY_TOOL = /(?:^|_)(?:submit_(?:\w+_)?application|apply_(?:to_|for_)?jobs?|easy_apply)(?:_|$)/;
// v2: worktrees share refs, config and hooks with the main repo, so these could rewrite master or run code from any folder.
const GIT_REF = /\bgit(?:\s+-c\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+(?:update-ref|symbolic-ref|filter-branch|filter-repo|replace|config)\b|\bgit\s+-c\s+[\w.-]+=|core\.hookspath|core\.fsmonitor|core\.sshcommand|include\.path|includeif\./;

// ToolSearch only loads tool schemas (headless claude -p defers MCP tools and web search behind it); what may be called is still checked.
const READ_TOOLS = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'TodoWrite', 'LS', 'ToolSearch'];
// Text, not paths: a Write whose content or a Bash description mentions C:\Windows is fine.
const NOT_PATHS = ['command', 'content', 'new_string', 'old_string', 'new_source', 'description', 'prompt'];
const TRASH_REASON = 'Permanent delete is blocked. Use ollie-trash <path> (moves to Recycle Bin)';

const ENV_FALLBACK = { windir: 'C:\\Windows', systemroot: 'C:\\Windows', programfiles: 'C:\\Program Files', 'programfiles(x86)': 'C:\\Program Files (x86)', programdata: 'C:\\ProgramData' };
const env = (k) => process.env[k] ?? ENV_FALLBACK[k.toLowerCase()];

// Expand env vars, unify slashes, map Git Bash /c/ and \\host\C$ to c:/, lowercase, then resolve what Win32 would:
// 8.3 names, NTFS streams, trailing dots, . and .. segments.
function norm(s) {
  let p = s
    .replace(/\$\{env:([^}]+)\}|\$env:(\w+)|%([\w()]+)%|\$([a-z]\w*)/gi, (m, a, b, c, d) => env(a ?? b ?? c ?? d) ?? m)
    .replace(/[\\/]+/g, '/')
    .replace(/(^|[\s"'=(])\/([a-z])\//gi, '$1$2:/')
    .toLowerCase()
    .replace(/(^|[\s"'=(])\/[^/\s'"]+\/([a-z])\$(?=\/|$)/g, '$1$2:')
    .replace(/progra~([123])/g, (m, n) => ['program files', 'program files (x86)', 'programdata'][n - 1])
    .replace(/(\/[^/\s:'"]*\.[^/\s:'"]*):[^/\s'"]*/g, '$1')
    .replace(/([^/.\s])\.+(?=[/\s'";|&)]|$)/g, '$1')
    .replace(/\/\.(?=\/|$)/g, '');
  for (let q; (q = p.replace(/\/(?!\.\.?(?:\/|$))[^/'";|&]+\/\.\.(?=\/|$)/, '')) !== p;) p = q;
  return p.replace(/([a-z]:)(?:\/\.\.)+(?=\/|$)/g, '$1');
}
// Drop what shells strip before running: PowerShell backticks, cmd carets, empty quotes.
const unescape = (s) => s.replace(/[`^]|''|""/g, '');

// MCP tool part after the last "__", camelCase split, tested as whole "_"-separated parts.
const mcpTool = (name) => (name.startsWith('mcp__') ? name.slice(name.lastIndexOf('__') + 2) : '');
const hasPart = (s, words) => new RegExp(`(^|[_\\W])(${words})([_\\W]|$)`, 'i').test(String(s).replace(/([a-z])([A-Z])/g, '$1_$2'));
const READ_WORDS = 'get|list|search|read|query';
const isRead = (name, words = READ_WORDS) => READ_TOOLS.includes(name) || hasPart(mcpTool(name), words);
// Watch: no 'query' (a query tool can run CREATE/DELETE). Away: only these MCP tools pass without a card.
const WATCH_READ = 'get|list|search|read';
const AWAY_READ = 'get|list|search|read|query|fetch|describe|status|info|snapshot|screenshot';
const UI_SERVER = /^mcp__(?:windows-mcp|claude-in-chrome|[\w-]*playwright)/i;

const INSTALL = new RegExp(['\\b(?:winget|choco|scoop|msiexec|install-module|install-script|install-package|add-appxpackage)\\b',
  '\\b(?:pip3?|uv\\s+pip|-m\\s+pip)\\s+install\\b', '\\b(?:cargo|uv\\s+tool|go|dotnet\\s+tool)\\s+install\\b',
  '\\b(?:npm|pnpm)\\s+(?:i|install|add)\\b[^;|&]*\\s(?:-g|--global)\\b', '\\b(?:npm|pnpm)\\s+(?:-g|--global)\\s+(?:i|install|add)\\b',
  '\\byarn\\s+global\\s+add\\b', '\\bsetup[\\w.-]*\\.exe\\b', 'installer[\\w.-]*\\.exe\\b', '\\.msi\\b', '\\.exe\\s*\\/s'].join('|'));
const SEND = new RegExp(['\\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\\b[^;|&]*\\s(?:-x\\s*(?:post|put|patch|delete)'
  + '|--request[\\s=]*(?:post|put|patch|delete)|-d\\b|--data|-f\\s+\\S*=|--form|--json|-t\\b|--upload|--post|-body\\b|-infile\\b|-method\\s+(?:post|put|patch|delete))',
  '\\b(?:requests|httpx)\\.(?:post|put|patch|request)\\(', '\\b(?:httpx|urllib)\\b[^;|&]*\\bdata\\s*=', '\\bfetch\\([^)]*method\\s*:\\s*[\'"]?(?:post|put|patch)',
  'send-mailmessage|smtp|mailto:|outlook\\.application'].join('|'));
const PUBLISH = new RegExp(['\\bgit(?:\\s+-c\\s+\\S+|\\s+--?[\\w-]+(?:=\\S+)?)*\\s+push\\b', '\\b(?:cargo|npm|pnpm|yarn|twine|docker|podman|poetry|gem)\\s+(?:push|publish|upload)\\b',
  '\\bgh\\s+(?:(?:issue|pr|release|repo|gist)\\s+(?:create|comment|edit|close|merge|review|upload)'
  + '|api\\b[^;|&]*\\s(?:-f|--field|--raw-field|--input|-x\\s*(?:post|put|patch|delete)|--method[\\s=]*(?:post|put|patch|delete)))\\b',
  '\\bvercel\\b(?:\\s+--prod|\\s+deploy|\\s*(?=$|[;|&]))', '\\bnetlify\\s+deploy\\b', '\\bdeploy\\b'].join('|'));

function riskOf(name, text, file, input) {
  const mcp = name.startsWith('mcp__') ? name.split('__').slice(2).join('__').toLowerCase() : '';
  if (INSTALL.test(text)) return 'install';
  if (SEND.test(text)) return 'send';
  // Driving a desktop or browser can send anything: typing, clicks, keys, scripts, uploads.
  if (UI_SERVER.test(name) && /click|type|fill|press|key|shortcut|javascript|evaluate|code|powershell|upload|form_input|computer|batch/.test(mcp)) return 'send';
  if (mcp && (/^(?:post|put|patch|delete)$/i.test(input.method ?? '') || input.body != null)) return 'send';
  if (mcp && !hasPart(mcpTool(name), AWAY_READ)) {
    if (/send|reply|forward|share|create_event|invite|broadcast|notify/.test(mcp)) return 'send';
    if (/publish|deploy|release|edit_version|pr_manage|create_pr|push|upload/.test(mcp)) return 'publish';
    if (/pay|checkout|purchase|order/.test(mcp)) return 'payment';
  }
  if (PUBLISH.test(text)) return 'publish';
  if (/\.env\b|credentials|id_rsa|\.pem|cmdkey|vault/.test(`${text} ${file}`)) return 'credentials';
  return null;
}

const LEVELS = ['watch', 'assist', 'master'];
// A job's cap only ever lowers the level; a cap that isn't a level means watch.
export const capLevel = (level, cap) => (cap ? LEVELS[Math.min(LEVELS.indexOf(level), Math.max(0, LEVELS.indexOf(cap)))] : level);
// A job's tool allowlist: exact names, or a prefix ending in '*'.
const listed = (name, list) => String(list).split(',').some((p) => p && (p.endsWith('*') ? String(name).startsWith(p.slice(0, -1)) : name === p));

// maxLevel / onlyTools: a job's limits from its launch env (engine runJob limits). Both can only take away.
export function checkToolCall({ tool_name: name, tool_input = {} }, { level: given, away, alwaysAllow = [], maxLevel, onlyTools }) {
  // Headless Claude Code reads web pages through a 'web-fetch' subagent instead of a WebFetch tool: judge it as WebFetch.
  // Its own tool calls come back through this hook with the same limits, and agents can't write .claude/agents (CLAUDE_CFG) to redefine it.
  const tool_name = name === 'Agent' && tool_input?.subagent_type === 'web-fetch' ? 'WebFetch' : name;
  const level = capLevel(given, maxLevel);
  const raw = typeof tool_input.command === 'string' ? unescape(tool_input.command) : '';
  // Three spellings of one command: as written, quotes removed, and also backslashes before letters removed (r\m).
  const cmd = norm(raw);
  const bare = norm(raw.replace(/['"]/g, ''));
  const words = norm(raw.replace(/['"]/g, '').replace(/\\(?=[a-z])/gi, ''));
  const hit = (re) => re.test(cmd) || re.test(bare) || re.test(words);
  const file = norm(String(tool_input.file_path ?? tool_input.notebook_path ?? tool_input.path ?? ''));
  const paths = Object.entries(tool_input).filter(([k, v]) => typeof v === 'string' && !NOT_PATHS.includes(k)).map(([, v]) => norm(v).replace(/ +(?=\/|$)/g, ''));
  const mcp = mcpTool(tool_name);
  const out = (decision, reason, category = null) => ({ decision, reason, category });
  const { PROTECTED, PRIVATE } = pathRules();

  if (onlyTools && !listed(tool_name, onlyTools)) return out('deny', `This job may only use: ${onlyTools}`);
  if (name === 'Agent' && tool_name === 'WebFetch' && /linked\s*in|lnkd/.test(String(tool_input.prompt ?? '').normalize('NFKC').toLowerCase().replace(/%2e|\[\.\]|\(dot\)|\s+dot\s+/g, '.'))) return out('deny', 'LinkedIn is off limits to agents (its terms ban automation). Use WebSearch, or leave the link for the user');
  // Agents run headless: a question would park the task on a card for up to 12 h with no way to answer it.
  if (tool_name === 'AskUserQuestion') return out('deny', 'Nobody can answer questions here. Use your best judgement, or stop and say what you need in your final message.');
  // Any tool, readers included: agents never see the mail token, even encrypted (DPAPI decrypts as the same user).
  if (hit(PRIVATE) || paths.some((p) => PRIVATE.test(p))) return out('deny', "Ollie's data (mail, mail token, chats, control files) is off limits to agents");
  if (hit(ENCODED)) return out('deny', 'Hidden command: -EncodedCommand is never allowed. Write the command out in plain text');
  if (hit(ELEVATE)) return out('deny', 'Elevation (runas/sudo/UAC bypass) is never allowed');
  // WebFetch is a reader but fetches LinkedIn itself; WebSearch only queries a search engine.
  if (tool_name !== 'WebSearch' && (tool_name === 'WebFetch' || !READ_TOOLS.includes(tool_name)) && (hit(LINKEDIN) || paths.some((p) => LINKEDIN.test(p))))
    return out('deny', 'LinkedIn is off limits to agents (its terms ban automation). Use WebSearch, or leave the link for the user');
  if (APPLY_TOOL.test(mcp.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase())) return out('deny', 'Ollie never submits applications or forms in the user\'s name. The user does');
  if (hit(GIT_REF)) return out('deny', 'git ref rewrites, git config and hook redirects are blocked (they could move master or run code)');
  // Path checks apply to every tool except Claude's built-in readers: an MCP tool's name says nothing about what it writes.
  if (!READ_TOOLS.includes(tool_name)) {
    if (paths.some((p) => PROTECTED.test(p) || PROTECTED_NAMES.test(p)) || PROTECTED_NAMES.test(cmd) || PROTECTED_NAMES.test(bare)
      || ((PROTECTED.test(cmd) || PROTECTED.test(bare)) && hit(WRITE)))
      return out('deny', 'Protected system or Ollie folder: writes, moves, deletes and ACL changes are blocked');
    if (hit(LINK) && /ollie/.test(cmd)) return out('deny', 'Links into Ollie folders are blocked');
    const readOnly = !hit(WRITE) && cmd.split(/[;&|]+/).every((s) => !s.trim() || READ_CMD.test(s.replace(/^\s*(?:\$\w+\s*=\s*)?[($@{\s]*/, '').split(/\s+/)[0]));
    if (cmd && !readOnly && (hit(CONTROL) || (hit(/\bsettings\.json\b/) && /ollie/.test(cmd))))
      return out('deny', "Ollie's control files (ctx.json, settings.json, agent-*.json) can only be changed by Ollie");
    // Claude Code's own config could switch hooks off (disableAllHooks) or add an approving hook.
    if (paths.some((p) => CLAUDE_CFG.test(p)) || (cmd && !readOnly && hit(CLAUDE_CFG)))
      return out('deny', "Claude Code's settings and hook files can't be changed by Ollie's agents");
  }
  const mcpText = mcp && !isRead(tool_name) ? unescape(Object.values(tool_input).filter((v) => typeof v === 'string').join('\n')).toLowerCase() : '';
  if (hit(DELETE) || DELETE_API.test(mcpText)) return out('deny', TRASH_REASON);
  const DEL = 'delete|remove|trash|rm';
  if (mcp && !tool_name.startsWith('mcp__ollie__') && (hasPart(mcp, DEL) || ['mode', 'action', 'operation'].some((k) => hasPart(tool_input[k] ?? '', DEL))))
    return out('deny', TRASH_REASON);

  const category = riskOf(tool_name, `${cmd} ${words}`, file, tool_input);
  if (level === 'watch') return isRead(tool_name, WATCH_READ) ? out('allow', 'read-only tool') : out('deny', 'Watch level: read-only tools only');
  if (level === 'assist') return isRead(tool_name) ? out('allow', 'read-only tool') : out('ask', 'Assist level: needs approval', category);
  if (away && category && !alwaysAllow.includes(category)) return out('ask', `Risky (${category}) while you are away`, category);
  // Away: an MCP tool is let through only when its name says it reads.
  if (away && !category && mcp && !tool_name.startsWith('mcp__ollie__') && !hasPart(mcp, AWAY_READ))
    return out('ask', 'Tool may change or send something while you are away');
  return out('allow', 'master');
}
