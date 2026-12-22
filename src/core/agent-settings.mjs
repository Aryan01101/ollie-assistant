// Writes the --settings and --mcp-config files every agent is started with.
// node/env: the interpreter for the hook and MCP server. The app passes Electron's own exe with ELECTRON_RUN_AS_NODE=1.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function buildAgentFiles(dataDir, srcDir, { node = 'node', env = {} } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const settingsPath = join(dataDir, 'agent-settings.json');
  const mcpConfigPath = join(dataDir, 'agent-mcp.json');
  // The hook inherits ELECTRON_RUN_AS_NODE from the agent's env, which the runner sets.
  const hook = { type: 'command', command: `"${node}" "${join(srcDir, 'hooks', 'pretool.mjs')}" "${dataDir}"`, timeout: 43500 };
  writeFileSync(settingsPath, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [hook] }] } }, null, 2));
  writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { ollie: { command: node, args: [join(srcDir, 'mcp', 'approve.mjs'), dataDir], env } } }, null, 2));
  return { settingsPath, mcpConfigPath };
}
