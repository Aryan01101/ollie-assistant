// Localhost control API, called by the PreToolUse hook and the MCP approval tool.
// GET /ctx gives level/away/alwaysAllow from memory (never from disk, where an agent could forge them).
// POST /approval waits for the user's answer on a card. POST /event (Stop hook) is acknowledged at once and handed to onEvent.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { writeCtx } from './ctx.mjs';

export function startServer({ engine, dataDir, getCtx, onEvent }) {
  const token = randomBytes(24).toString('hex');
  const server = createServer(async (req, res) => {
    const reply = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const route = `${req.method} ${req.url}`;
    if (route !== 'POST /approval' && route !== 'GET /ctx' && route !== 'POST /event') return reply(404, { error: 'not found' });
    const given = Buffer.from(String(req.headers['x-ollie-token'] ?? ''));
    if (given.length !== token.length || !timingSafeEqual(given, Buffer.from(token))) return reply(403, { error: 'bad token' });
    if (route === 'GET /ctx') {
      const ctx = getCtx?.();
      return ctx ? reply(200, ctx) : reply(503, { error: 'no ctx' });
    }
    let body;
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      body = JSON.parse(raw);
    } catch { return reply(400, { error: 'bad json' }); }
    if (route === 'POST /event') {
      reply(202, { ok: true }); // the hook must never wait on Ollie
      const { session_id, cwd, transcript_path } = body ?? {};
      Promise.resolve().then(() => onEvent?.({ session_id, cwd, transcript_path })).catch(() => {});
      return;
    }
    const { session_id, tool_name, tool_input, category, reason } = body;
    // The hook gave up or was killed: nobody is waiting for this card any more.
    let cardId = null;
    res.on('close', () => { if (!res.writableEnded && cardId !== null) engine.answerCard(cardId, false); });
    try {
      const allow = await engine.requestApproval({ sessionId: session_id, tool_name, tool_input, category, reason }, { onCard: (id) => { cardId = id; } });
      reply(200, { allow: allow === true });
    } catch {
      reply(200, { allow: false });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      writeCtx(dataDir, { port, token });
      resolve({ port, token, close: () => { server.closeAllConnections(); server.close(); } });
    });
  });
}
