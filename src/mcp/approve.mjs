// stdio MCP server "ollie" with tool "approve": the --permission-prompt-tool for every agent.
// argv[2] = Ollie data dir. Fails closed: core down or ctx missing → deny.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readCtx } from '../core/ctx.mjs';
import { postApproval } from '../hooks/pretool.mjs';
import { config } from '../core/config.mjs';

const dataDir = process.argv[2] || process.env.OLLIE_DATA || config.paths.data;
const server = new McpServer({ name: 'ollie', version: '0.1.0' });

server.registerTool('approve', {
  description: 'Ask the Ollie user to approve a tool call',
  inputSchema: { tool_name: z.string(), input: z.record(z.string(), z.unknown()), tool_use_id: z.string().optional() },
}, async ({ tool_name, input }) => {
  const ctx = readCtx(dataDir);
  // shortcut: session_id is unknown here (Claude does not pass it), so the engine must match the card some other way.
  const allow = ctx ? await postApproval(ctx, { tool_name, tool_input: input, category: 'auto-mode', reason: 'Auto mode asked for permission', session_id: null }).catch(() => false) : false;
  const decision = allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Denied by user' };
  return { content: [{ type: 'text', text: JSON.stringify(decision) }] };
});

await server.connect(new StdioServerTransport());
