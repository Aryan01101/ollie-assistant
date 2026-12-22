import { PERSONA } from './persona.mjs';
import { config } from './config.mjs';

// Local Ollama calls. Each has a timeout (8 s default) and throws on error.
// think:false is needed on Ollama 0.40: it ignores /no_think and thinks anyway (5 s vs 1.8 s warm).
const NO_THINK = { think: false };
const api = (path) => new URL(path, config.models.ollamaUrl).href;
const URL_ = api('/api/chat');
const { chat: CHAT, vision: VISION } = config.models.local;
export const MODELS = Object.freeze([CHAT, VISION]);
// Ollie's models free their memory this long after the last use, whatever Ollama's own default is.
const KEEP_ALIVE = config.models.keepAlive;

// Resource yield (core/yield.mjs): while the gate returns a reason, no local model call is made, so nothing loads.
let gate = () => '';
export const setGate = (fn) => { gate = fn; };
// Model log (core/models.mjs): every local call is recorded with what it was for.
let onLocal = () => {};
export const setOnLocal = (fn) => { onLocal = fn; };

export async function chat(model, messages, { timeoutMs = 8000, purpose = 'local call', ...extra } = {}) {
  const why = gate();
  if (why) throw new Error(`yielding: ${why}`);
  try { onLocal({ model, purpose }); } catch {}
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: false, keep_alive: KEEP_ALIVE, ...extra }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text()}`);
  const j = await res.json();
  return String(j.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

export async function classify(text) {
  const out = await chat(CHAT, [
    { role: 'system', content: 'Classify the user message. Reply with one word: "chat" if it is small talk or a quick question you can answer from knowledge alone, "mission" if it needs actions on the PC, files, research, code or any real work.' },
    { role: 'user', content: `${text} /no_think` },
  ], { ...NO_THINK, purpose: 'sorting a chat message' });
  return /^\W*chat\b/i.test(out) ? 'chat' : 'mission';
}

// context: optional labelled project knowledge from core/projects.mjs, appended to the persona.
export const chatReply = (text, context = '') => chat(CHAT, [
  { role: 'system', content: context ? `${PERSONA}\n\n${context}` : PERSONA },
  { role: 'user', content: `${text} /no_think` },
], { ...NO_THINK, purpose: 'chat reply' });

export const describeImage = (base64png) => chat(VISION, [
  { role: 'user', content: 'Describe what is on this screen in one short line.', images: [base64png] },
], { purpose: 'screen glance' });

// What Ollie's loaded models hold: VRAM and system RAM in MB (zeros if Ollama is down). Other apps' models are not counted.
export async function ownModels() {
  try {
    const r = await fetch(api('/api/ps'), { signal: AbortSignal.timeout(3000) });
    const mine = ((await r.json()).models || []).filter((m) => MODELS.includes(m.name || m.model));
    const mb = (f) => Math.round(mine.reduce((a, m) => a + f(m), 0) / 2 ** 20);
    return { vramMb: mb((m) => m.size_vram || 0), ramMb: mb((m) => Math.max(0, (m.size || 0) - (m.size_vram || 0))), names: mine.map((m) => m.name) };
  } catch { return { vramMb: 0, ramMb: 0, names: [] }; }
}
export const ownVramMb = async () => (await ownModels()).vramMb;

// Free Ollie's models now (keep_alive 0). Errors are ignored: Ollama may be down, which is the same result.
export async function unloadModels(names = MODELS) {
  await Promise.all(names.map((model) => fetch(api('/api/generate'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, keep_alive: 0 }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null)));
}
