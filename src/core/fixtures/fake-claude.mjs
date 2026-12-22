// Stands in for claude.exe in tests. Scenario from FAKE_CLAUDE: ok | noresult | slow.
let prompt = '';
for await (const d of process.stdin) prompt += d;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sid = 'sess-123';
const scenario = process.env.FAKE_CLAUDE || 'ok';

out({ type: 'system', subtype: 'init', session_id: sid, cwd: process.cwd() });
out({ type: 'assistant', session_id: sid, message: { content: [
  { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'python render.py image x' } },
] } });

if (scenario === 'noresult') {
  process.stderr.write('boom: process crashed\n');
  process.exit(1);
}
if (scenario === 'slow') await new Promise((r) => setTimeout(r, 30000));

out({ type: 'assistant', session_id: sid, message: { content: [{ type: 'text', text: 'working on it' }] } });
out({ type: 'result', subtype: 'success', is_error: false, session_id: sid, total_cost_usd: 0.25,
  result: `got: ${prompt.trim()} args=${process.argv.slice(2).join(' ')} path=${process.env.PATH.split(';')[0]}` });
